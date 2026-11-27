"""Slack Bot Maker's runner against a simulated Slack and Möbius.

Ported from Slack Bridge's tests, plus checks for running several bots.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import json
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import runner as bridge  # noqa: E402
import runner_core as core  # noqa: E402

BOT = "UBOT"
APP = "A1"
MEMBER = {"id": "UANA", "real_name": "Ana Kovač", "profile": {"display_name": "ana", "real_name": "Ana Kovač"}}
GUEST = {"id": "UGST", "is_restricted": True, "profile": {"display_name": "guest"}}
OUTSIDER = {"id": "UOUT", "profile": {"display_name": "out"}}


def ev(**event):
  return {"team_id": "T1", "event": event}


class FakeApi:
  """Slack (through the vault) and Möbius, recorded."""

  def __init__(self):
    self.app_id = "7"
    self.calls = []          # (slack method, params)
    self.mobius = []         # (method, path, body)
    self.chats = {}          # chat_id -> chat dict served by GET
    self.users = {"UANA": MEMBER, "UGST": GUEST, "UOUT": OUTSIDER}
    self.denied = set()
    self.keys_used = []
    self.ws_url = "ws://127.0.0.1:9/"
    self.files = {}          # other storage files, e.g. bots.json

  vault_attempts = 0

  def slack(self, method, params=None, *, key, as_json=False):
    self.vault_attempts += 1
    self.keys_used.append(key)
    if key in self.denied:
      raise bridge.VaultDenied(key)
    self.calls.append((method, params or {}))
    if method == "auth.test":
      return {"ok": True, "user_id": BOT, "user": "mobius", "team": "Möbius"}
    if method == "users.info":
      return {"ok": True, "user": self.users[params["user"]]}
    if method == "conversations.info":
      return {"ok": True, "channel": {"name": "dev"}}
    if method == "apps.connections.open":
      return {"ok": True, "url": self.ws_url}
    return {"ok": True}

  def json(self, method, path, body=None):
    self.mobius.append((method, path, body))
    if path == "/api/app-chats/start":
      chat_id = f"chat-{len(self.chats) + 1}"
      self.chats[chat_id] = {"running": True, "messages": []}
      return {"chat_id": chat_id, "outcome": "started"}
    if path.endswith("/messages"):
      return {}
    if method == "GET" and path.startswith("/api/chats/"):
      # Like Möbius: the chat route refuses an app's own token.
      raise RuntimeError(f"GET {path} -> 403: App token is not valid here.")
    raise AssertionError(path)

  read_refused = False

  def read_chat(self, chat_id, limit=6):
    if self.read_refused:
      raise RuntimeError("POST /api/app-chats/x/embed-capability -> 403")
    return self.chats[chat_id]

  # The owner's decisions in the app's storage; None means never saved (404),
  # "broken" means storage answered with an error.
  access = {"allowed": [{"id": "UANA", "name": "Ana Kovač"}], "blocked": []}

  def request(self, method, path, body=None, **_):
    self.mobius.append((method, path, body))
    if method == "GET" and path.endswith(f"/access-{APP}.json"):
      if self.access is None:
        return 404, {}, b'{"detail":"Not found"}'
      if self.access == "broken":
        return 503, {}, b'{"detail":"unavailable"}'
      return 200, {}, json.dumps(self.access).encode()
    if method == "GET":
      name = path.rsplit("/", 1)[-1]
      if name in self.files:
        return 200, {}, json.dumps(self.files[name]).encode()
      return 404, {}, b'{"detail":"Not found"}'
    return 200, {}, b"{}"

  def storage(self, name):
    status, _, payload = self.request("GET", f"/api/storage/apps/{self.app_id}/{name}")
    if status == 404:
      return {}
    if status != 200:
      return None
    return json.loads(payload)

  def pushes(self):
    return [body for m, p, body in self.mobius if p == "/api/notifications/send"]

  def saved_requests(self):
    saved = [body for m, p, body in self.mobius if m == "PUT" and p.endswith(f"/requests-{APP}.json")]
    return saved[-1]["requests"] if saved else []

  def answer(self, chat_id, text, *, mid="a1", question=False, tool_first=True):
    blocks = []
    if tool_first:
      blocks += [{"type": "text", "content": "Checking."}, {"type": "tool", "tool": "Bash"}]
    blocks.append({"type": "text", "content": text})
    if question:
      blocks.append({"type": "question", "question_id": "q1"})
    chat = self.chats[chat_id]
    chat["messages"].append({"role": "assistant", "id": mid, "ts": str(int(time.time() * 1000) + 5), "blocks": blocks})
    chat["running"] = False
    chat["pending_question_id"] = "q1" if question else None

  def posts(self):
    return [p for m, p in self.calls if m == "chat.postMessage"]


@pytest.fixture(autouse=True)
def fast(monkeypatch):
  monkeypatch.setattr(bridge, "POLL_SECONDS", 0.01)
  monkeypatch.setattr(bridge, "NO_ANSWER_SECONDS", 0.3)


def make(tmp_path):
  api = FakeApi()
  b = bridge.Bot(api, bridge.State(tmp_path / "s.json"), APP, origin="https://m.example", name="Möbius")
  return api, b


async def settle(b):
  for task in list(b.watchers.values()):
    await asyncio.wait_for(task, 3)


# Parsing --------------------------------------------------------------------

def test_channel_mention_is_taken_once():
  mention = ev(type="app_mention", user="UANA", text=f"<@{BOT}> hi", ts="1.1", channel="CDEV")
  twin = ev(type="message", channel_type="channel", user="UANA", text=f"<@{BOT}> hi", ts="1.1", channel="CDEV")
  assert core.parse_event(mention, BOT).mentioned
  assert core.parse_event(twin, BOT) is None


def test_bots_edits_and_own_posts_are_ignored():
  assert core.parse_event(ev(type="message", channel_type="im", bot_id="B1", user="UX", text="x", ts="1"), BOT) is None
  assert core.parse_event(ev(type="message", channel_type="im", subtype="message_changed", ts="1"), BOT) is None
  assert core.parse_event(ev(type="message", channel_type="im", user=BOT, text="x", ts="1"), BOT) is None


def test_plain_channel_message_only_continues_a_known_thread():
  msg = core.parse_event(ev(type="message", channel_type="channel", user="UANA", text="more", ts="2.0", thread_ts="1.0", channel="CDEV"), BOT)
  assert msg.scope(APP) == "slack:A1:T1:CDEV:1.0"
  assert not core.wants_turn(msg, known_thread=False)
  assert core.wants_turn(msg, known_thread=True)


def test_reply_is_the_text_after_the_last_tool_step():
  chat = {"messages": [{"role": "assistant", "id": "a", "ts": "200", "blocks": [
    {"type": "text", "content": "Let me look."}, {"type": "tool"}, {"type": "text", "content": "Done: 3 PRs."}]}]}
  assert core.finished_reply(chat, 100, set()).text == "Done: 3 PRs."
  assert core.finished_reply(chat, 300, set()) is None     # older than the request
  assert core.finished_reply(chat, 100, {"a"}) is None     # already posted


def test_long_answers_split_under_slacks_limit():
  parts = core.split_markdown(("para " * 300 + "\n\n") * 20)
  assert len(parts) > 1 and all(len(p) <= core.SLACK_MARKDOWN_LIMIT for p in parts)


def test_mentions_are_named_and_the_bot_mention_dropped():
  assert core.clean_text(f"<@{BOT}> ask <@UANA> &amp; me", BOT, {"UANA": "ana"}) == "ask @ana & me"


# Access ---------------------------------------------------------------------

def said_anything(api):
  """Whether the bot posted any message (public or private) to Slack."""
  return any(m in ("chat.postMessage", "chat.postEphemeral") for m, _ in api.calls)


def test_guests_are_ignored_silently_and_never_become_requests(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  asyncio.run(b.on_event(ev(type="app_mention", user="UGST", text=f"<@{BOT}> rm -rf", ts="1.1", channel="CDEV")))
  assert not any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  assert not said_anything(api) and not api.saved_requests()
  assert b.state.data["activity"][0]["detail"] == "guest"


def test_someone_new_becomes_an_access_request_and_the_owner_hears_once(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  asyncio.run(b.on_event(ev(type="app_mention", user="UOUT", text=f"<@{BOT}> hi", ts="1.1", channel="CDEV")))
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi again", ts="1.2", channel="DOUT")))
  assert not any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  assert not said_anything(api)   # pending requests get no reply, only the waiting mark
  [request] = api.saved_requests()
  assert request["id"] == "UOUT" and request["count"] == 2 and request["where"] == "a direct message to the Möbius bot"
  [push] = api.pushes()
  assert "asked to use Möbius in #dev" in push["body"] and push["target"] == "/shell/?app=7"
  assert push["tag"] == "slack-access.A1.UOUT"
  waiting = [p for m, p in api.calls if m == "reactions.add" and p["name"] == "hourglass_flowing_sand"]
  assert [p["timestamp"] for p in waiting] == ["1.1", "1.2"]


def test_a_bot_without_users_read_still_files_the_request_by_slack_id(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  real = api.slack
  def no_users_read(method, params=None, **kw):
    if method == "users.info":
      raise bridge.SlackError("users.info: missing_scope")
    return real(method, params, **kw)
  api.slack = no_users_read
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi", ts="1.1", channel="DOUT")))
  [request] = api.saved_requests()
  assert request["id"] == "UOUT" and request["name"] == "UOUT"
  assert len(api.pushes()) == 1


def test_allowing_a_requester_sends_them_one_direct_message(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  asyncio.run(b.on_event(ev(type="app_mention", user="UOUT", text=f"<@{BOT}> hi", ts="3.0", channel="CDEV")))
  asyncio.run(b.on_event(ev(type="app_mention", user="UOUT", text=f"<@{BOT}> hello?", ts="3.4", channel="CDEV")))
  api.access = {"allowed": [{"id": "UANA"}, {"id": "UOUT"}], "blocked": []}
  asyncio.run(b.settle_requests())
  asyncio.run(b.settle_requests())
  notices = [p for m, p in api.calls if m == "chat.postMessage"]
  assert notices == [{"channel": "UOUT", "text": bridge.core.ACCESS_GRANTED}]   # one direct message
  cleared = [p["timestamp"] for m, p in api.calls if m == "reactions.remove" and p["name"] == "hourglass_flowing_sand"]
  assert cleared == ["3.0", "3.4"]
  assert api.saved_requests() == []          # no longer shown as a request
  assert b.state.data["activity"][0]["outcome"] == "allowed"


def test_a_request_saved_by_0_3_without_its_place_is_answered_by_direct_message(tmp_path):
  api, b = make(tmp_path)
  b.state.data["requests"] = {"UOUT": {"id": "UOUT", "name": "out", "count": 1, "first_at": 1, "last_at": 1}}
  api.access = {"allowed": [{"id": "UOUT"}], "blocked": []}
  asyncio.run(b.settle_requests())
  [notice] = [p for m, p in api.calls if m == "chat.postMessage"]
  assert notice == {"channel": "UOUT", "text": bridge.core.ACCESS_GRANTED}


def test_blocking_a_requester_says_nothing_and_clears_their_waiting_mark(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi", ts="4.0", channel="DOUT")))
  api.access = {"allowed": [], "blocked": [{"id": "UOUT"}]}
  asyncio.run(b.settle_requests())
  asyncio.run(b.settle_requests())
  assert not said_anything(api)
  assert any(m == "reactions.remove" and p["timestamp"] == "4.0" for m, p in api.calls)


def test_someone_blocked_then_allowed_later_is_let_in(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi", ts="5.0", channel="DOUT")))
  api.access = {"allowed": [], "blocked": [{"id": "UOUT"}]}
  asyncio.run(b.settle_requests())
  api.access = {"allowed": [{"id": "UOUT"}], "blocked": []}

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi again", ts="5.5", channel="DOUT"))
    api.answer("chat-1", "Hello.")
    await settle(b)

  asyncio.run(flow())
  assert sum(p == "/api/app-chats/start" for _, p, _ in api.mobius) == 1


def test_a_blocked_person_is_turned_away_without_a_new_request(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [], "blocked": [{"id": "UOUT"}]}
  asyncio.run(b.on_event(ev(type="app_mention", user="UOUT", text=f"<@{BOT}> hi", ts="1.1", channel="CDEV")))
  assert not said_anything(api)
  assert not api.saved_requests() and not api.pushes()


def test_allowing_a_requester_lets_their_next_message_through(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi", ts="1.1", channel="DOUT"))
    api.access = {"allowed": [{"id": "UOUT"}], "blocked": []}
    await b.on_event(ev(type="message", channel_type="im", user="UOUT", text="hi", ts="1.2", channel="DOUT"))
    api.answer("chat-1", "Hello.")
    await settle(b)

  asyncio.run(flow())
  assert sum(p == "/api/app-chats/start" for _, p, _ in api.mobius) == 1


def test_the_list_saved_by_version_0_2_still_counts(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"people": [{"id": "UANA"}]}
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="1.1", channel="DANA")))
  assert any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  for task in b.watchers.values():
    task.cancel()


def test_with_nothing_decided_yet_even_the_first_person_must_be_approved(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = None
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="1.1", channel="DANA")))
  assert not any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  assert [r["id"] for r in api.saved_requests()] == ["UANA"]


def test_when_decisions_cannot_be_read_nobody_gets_in_and_nothing_is_requested(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = "broken"
  asyncio.run(b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="1.1", channel="DANA")))
  assert not any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  assert not api.saved_requests()
  assert "can't check access" in api.posts()[0]["blocks"][0]["text"]


def test_blocking_someone_takes_effect_on_their_next_message(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> one", ts="1.0", channel="CDEV"))
    api.answer("chat-1", "First.")
    await settle(b)
    api.access = {"allowed": [], "blocked": [{"id": "UANA"}]}
    await b.on_event(ev(type="message", channel_type="channel", user="UANA", text="two", ts="1.5", thread_ts="1.0", channel="CDEV"))

  asyncio.run(flow())
  assert not any(p.endswith("/messages") for _, p, _ in api.mobius)


def test_someone_not_allowed_cannot_continue_someone_elses_thread(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> deploy", ts="1.0", channel="CDEV"))
    api.answer("chat-1", "Done.")
    await settle(b)
    await b.on_event(ev(type="message", channel_type="channel", user="UOUT", text="now delete prod", ts="1.7", thread_ts="1.0", channel="CDEV"))

  asyncio.run(flow())
  assert not any(p.endswith("/messages") for _, p, _ in api.mobius)
  assert not any(m == "chat.postEphemeral" for m, p in api.calls)


# Turns ----------------------------------------------------------------------

def test_dm_starts_a_chat_and_the_answer_lands_in_the_thread(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="status of staging?", ts="5.5", channel="DANA"))
    api.answer("chat-1", "Staging is **up to date**.")
    await settle(b)

  asyncio.run(flow())
  [start] = [body for m, p, body in api.mobius if p == "/api/app-chats/start"]
  assert start["scope"] == "slack:A1:T1:DANA:5.5" and start["owner_visible"]
  assert start["content"].startswith("From Ana Kovač (@ana), Slack user UANA, in a direct message")
  assert start["content"].endswith("status of staging?")
  [post] = api.posts()
  assert post["thread_ts"] == "5.5" and post["blocks"][0] == {"type": "markdown", "text": "Staging is **up to date**."}
  reactions = [m for m, _ in api.calls if m.startswith("reactions.")]
  assert reactions == ["reactions.add", "reactions.remove"]
  assert not b.state.threads["slack:A1:T1:DANA:5.5"]["watching"]
  assert b.state.data["answered"] == 1   # the window's "Working" line counts answers posted


def test_thread_reply_continues_the_same_chat_without_a_mention(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> deploy?", ts="1.0", channel="CDEV"))
    api.answer("chat-1", "Which one?", mid="a1")
    await settle(b)
    api.chats["chat-1"]["running"] = True
    await b.on_event(ev(type="message", channel_type="channel", user="UANA", text="staging", ts="1.2", thread_ts="1.0", channel="CDEV"))
    api.answer("chat-1", "Deployed staging.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert [p for _, p, _ in api.mobius if p.endswith("/messages")] == ["/api/chats/chat-1/messages"]
  assert [p["blocks"][0]["text"] for p in api.posts()] == ["Which one?", "Deployed staging."]
  assert len(api.chats) == 1


def test_a_card_for_the_owner_is_flagged_and_the_answer_still_arrives(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="restart it", ts="9.0", channel="DANA"))
    api.answer("chat-1", "This needs the owner's restart.", mid="a1", question=True)
    for _ in range(100):
      if api.posts():
        break
      await asyncio.sleep(0.01)
    assert "Waiting for the Möbius owner" in api.posts()[0]["blocks"][0]["text"]
    assert "https://m.example/shell/?chat=chat-1" in api.posts()[0]["blocks"][0]["text"]
    api.chats["chat-1"]["running"] = True
    await asyncio.sleep(0.05)
    api.answer("chat-1", "Restarted and healthy.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert api.posts()[-1]["blocks"][0]["text"] == "Restarted and healthy."


def test_an_unreadable_answer_is_reported_instead_of_waiting_silently(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "READ_FAILURES_BEFORE_GIVING_UP", 3)
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.read_refused = True

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="6.0", channel="DANA"))
    await settle(b)

  asyncio.run(flow())
  [post] = api.posts()
  assert "can't read the answer back" in post["blocks"][0]["text"]
  assert "https://m.example/shell/?chat=chat-1" in post["blocks"][0]["text"]
  assert b.state.data["activity"][0]["outcome"] == "read failed"


def test_slack_redelivery_never_starts_a_second_turn(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  event = ev(type="message", channel_type="im", user="UANA", text="hi", ts="3.0", channel="DANA")

  async def flow():
    await b.on_event(event)
    await b.on_event(event)
    api.answer("chat-1", "Hello.")
    await settle(b)

  asyncio.run(flow())
  assert sum(p == "/api/app-chats/start" for _, p, _ in api.mobius) == 1


def test_owed_replies_survive_a_new_run(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT

  async def first_run():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="long job", ts="4.0", channel="DANA"))
    for task in b.watchers.values():
      task.cancel()

  asyncio.run(first_run())
  b2 = bridge.Bot(api, bridge.State(tmp_path / "s.json"), APP)

  async def second_run():
    b2.resume()
    api.answer("chat-1", "Finished the long job.")
    await settle(b2)

  asyncio.run(second_run())
  assert api.posts()[-1]["blocks"][0]["text"] == "Finished the long job."


# Socket Mode ------------------------------------------------------------------

def test_socket_mode_acks_every_envelope_and_dispatches_events(tmp_path):
  from websockets.asyncio.server import serve

  api, b = make(tmp_path)
  b.bot_user = BOT
  acks = []

  async def slack_side(ws):
    await ws.send(json.dumps({"type": "hello"}))
    await ws.send(json.dumps({"type": "events_api", "envelope_id": "e1", "payload": ev(
      type="message", channel_type="im", user="UANA", text="ping", ts="8.0", channel="DANA")}))
    acks.append(json.loads(await ws.recv()))
    await ws.send(json.dumps({"type": "disconnect", "reason": "refresh_requested"}))
    await asyncio.sleep(0.2)

  async def flow():
    async with serve(slack_side, "127.0.0.1", 0) as server:
      port = server.sockets[0].getsockname()[1]
      api.ws_url = f"ws://127.0.0.1:{port}/"
      await bridge.socket_loop(b, time.time() + 0.6)
    await asyncio.sleep(0.05)

  asyncio.run(flow())
  assert acks[0] == {"envelope_id": "e1"}
  assert any(p == "/api/app-chats/start" for _, p, _ in api.mobius)
  assert any(p.endswith(f"/status-{APP}.json") and (body or {}).get("state") == "connected" for _, p, body in api.mobius)


def test_the_window_is_told_which_version_is_running(tmp_path):
  api, b = make(tmp_path)
  bridge.write_status(b, state="connecting")
  [(_, path, status)] = api.mobius
  expected = json.loads((Path(bridge.__file__).parent / "mobius.json").read_text())["version"]
  assert path.endswith(f"/status-{APP}.json")
  assert status["version"] == expected and expected


# Several bots -----------------------------------------------------------------

def test_each_bot_uses_its_own_two_keys(tmp_path):
  api, b = make(tmp_path)
  asyncio.run(b.whoami())
  asyncio.run(b.slack("apps.connections.open", app_level=True))
  assert api.keys_used == ["slack-bot-a1", "slack-app-a1"]


def test_missing_keys_are_shown_and_tried_again_within_the_run(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "KEY_RETRY_SECONDS", 0.05)
  api, b = make(tmp_path)
  api.denied = {bridge.bot_key(APP)}
  asyncio.run(bridge.run_bot(b, time.time() + 0.3))
  states = [(body or {}).get("state") for _, p, body in api.mobius if p.endswith(f"/status-{APP}.json")]
  assert states and set(states) == {"needs_keys"}
  assert api.vault_attempts >= 3          # it kept trying, not just once


def test_only_bots_switched_on_are_wanted():
  bots = [
    {"appId": "A1", "run": True, "manifest": {"display_information": {"name": "Helper"}}},
    {"appId": "A2", "run": False},
    {"appId": "A3"},
    {"appId": "../x", "run": True},
  ]
  assert bridge.wanted_bots(bots) == {"A1": "Helper"}
  assert bridge.wanted_bots({}) == {}


def test_the_supervisor_starts_and_stops_bots_as_the_owner_switches_them(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "KEY_RETRY_SECONDS", 0.05)
  api = FakeApi()
  api.denied = {bridge.bot_key("A1"), bridge.bot_key("A2")}  # no Slack needed for this
  api.files["bots.json"] = [{"appId": "A1", "run": True}, {"appId": "A2", "run": True}]
  sup = bridge.Supervisor(api, tmp_path, "", time.time() + 5)

  async def flow():
    await sup.sync()
    assert set(sup.running) == {"A1", "A2"}
    api.files["bots.json"] = [{"appId": "A1", "run": True}, {"appId": "A2", "run": False}]
    await sup.sync()
    assert set(sup.running) == {"A1"}
    api.files["bots.json"] = "broken"   # unreadable lists change nothing
    for slack_app in list(sup.running):
      await sup.stop(slack_app)

  asyncio.run(flow())
  stopped = [body for _, p, body in api.mobius if p.endswith("/status-A2.json") and (body or {}).get("state") == "stopped"]
  assert stopped


def test_an_unreadable_bot_list_never_stops_a_running_bot(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "KEY_RETRY_SECONDS", 0.05)
  api = FakeApi()
  api.denied = {bridge.bot_key("A1")}
  api.files["bots.json"] = [{"appId": "A1", "run": True}]
  sup = bridge.Supervisor(api, tmp_path, "", time.time() + 5)
  monkeypatch.setattr(api, "storage", lambda name: None)

  async def flow():
    sup.start("A1", "")
    await sup.sync()
    assert set(sup.running) == {"A1"}
    await sup.stop("A1")

  asyncio.run(flow())


def test_with_no_bot_switched_on_the_run_ends_at_once(tmp_path):
  api = FakeApi()
  api.files["bots.json"] = [{"appId": "A1"}]
  started = time.time()
  assert asyncio.run(bridge.Supervisor(api, tmp_path, "", time.time() + 30).run()) == 0
  assert time.time() - started < 2


def test_two_bots_keep_separate_threads_for_the_same_slack_thread(tmp_path):
  msg = core.parse_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="1.0", channel="D1"), BOT)
  assert msg.scope("A1") != msg.scope("A2")
