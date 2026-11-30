#!/usr/bin/env python3
"""Slack Bot Maker's runner job: keeps every bot the owner switched on
connected to Slack over Socket Mode and turns Slack messages into agent turns
on this Möbius, posting each answer back into its Slack thread.

Adapted from Slack Bridge's bridge.py (MIT), generalised from one bot to
several. The platform starts this every minute and never runs two copies, so
a live run makes later ticks skip. A run ends before its two-hour app token
expires; replies still owed are saved and finished by the next run. Slack
tokens stay in the owner's key vault (two keys per bot): every Slack call is
a vault borrow, and the WebSocket address Slack returns needs no token.

It also posts for every scheduled poster (``kind: "poster"`` in bots.json)
when its moment comes, or when the owner presses Post now. A poster needs
only its bot token, so it holds no connection: each tick checks whether one
is due, and a run with only posters ends as soon as their posts are done.

Files in the app's storage, each with one writer:
  bots.json              the window: every bot, and ``run: true`` on running ones
  access-<APP>.json      the window: {"allowed": [...], "blocked": [...]}
  requests-<APP>.json    this job: people who asked to use that bot
  status-<APP>.json      this job: connection state, version, recent activity
  poster-<APP>.json      this job: a poster's last post and its results
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import runner_core as core  # noqa: E402

BOTS_FILE = "bots.json"
RUN_SECONDS = 100 * 60          # the job's app token lasts 2 hours
BOTS_POLL_SECONDS = 15           # how soon Run/Stop in the window takes effect
POLL_SECONDS = 4
NO_ANSWER_SECONDS = 180         # idle with no answer this long: tell Slack
GIVE_UP_SECONDS = 12 * 3600
KEY_RETRY_SECONDS = 120
CACHE_SECONDS = 300
HEARTBEAT_SECONDS = 60
REQUEST_RENOTIFY_SECONDS = 24 * 3600
WAITING_REACTION = "hourglass_flowing_sand"  # on a message whose sender awaits access
WAITING_KEEP = 5
DECISION_POLL_SECONDS = 15      # how soon an Allow reaches the person waiting
CHECK_FAILED = "Möbius can't check access right now. Please try again shortly."
READ_FAILURES_BEFORE_GIVING_UP = 15     # about a minute of refused reads
ACTIVITY_KEEP = 30
SEEN_KEEP = 500
POSTER_AGENT_SECONDS = 20 * 60  # longest Möbius may take to write a post
POSTER_KEEP = 10


def bot_key(app_id: str) -> str:
  return f"slack-bot-{app_id.lower()}"


def app_key(app_id: str) -> str:
  return f"slack-app-{app_id.lower()}"


class VaultDenied(Exception):
  """The key is missing or not approved for this app on that path."""


class SlackError(Exception):
  pass


class Mobius:
  """This Möbius's API with the job's app token."""

  def __init__(self, base: str, token: str, app_id: str):
    self.base = base.rstrip("/")
    self.token = token
    self.app_id = app_id
    self._readers: dict[str, tuple[float, str]] = {}  # chat_id -> (expiry, session)

  def request(self, method: str, path: str, body=None, raw: bytes | None = None,
              content_type: str = "application/json", timeout: float = 30,
              bearer: str | None = None, headers: dict | None = None):
    data = raw if raw is not None else (
      json.dumps(body).encode() if body is not None else None
    )
    req = urllib.request.Request(self.base + path, data=data, method=method)
    req.add_header("Authorization", f"Bearer {bearer or self.token}")
    for name, value in (headers or {}).items():
      req.add_header(name, value)
    if data is not None:
      req.add_header("Content-Type", content_type)
    try:
      with urllib.request.urlopen(req, timeout=timeout) as res:
        payload = res.read()
        return res.status, dict(res.headers), payload
    except urllib.error.HTTPError as err:
      return err.code, dict(err.headers or {}), err.read()

  def json(self, method: str, path: str, body=None, *, bearer: str | None = None,
           headers: dict | None = None) -> dict:
    status, _, payload = self.request(method, path, body, bearer=bearer, headers=headers)
    if status >= 400:
      raise RuntimeError(f"{method} {path} -> {status}: {payload[:300]!r}")
    return json.loads(payload or b"{}")

  def storage(self, name: str):
    """One of the app's storage files: its JSON, {} when it was never saved,
    or None when storage can't be read (callers then fail closed)."""
    status, _, payload = self.request("GET", f"/api/storage/apps/{self.app_id}/{name}")
    if status == 404:
      return {}
    if status != 200:
      return None
    try:
      return json.loads(payload)
    except ValueError:
      return None

  def read_chat(self, chat_id: str, limit: int = 6) -> dict:
    """One of this app's own chats, with its messages and running state.

    The owner-only chat route refuses app tokens; an app reads a chat it
    created through a short-lived participant session for that one chat
    (the same pass an app's embedded chat panel uses), refreshed before
    its 15-minute expiry.
    """
    instance = f"slack-bot-maker-job-{chat_id}"
    expiry, session = self._readers.get(chat_id, (0.0, ""))
    if time.time() >= expiry:
      grant = self.json("POST", f"/api/app-chats/{chat_id}/embed-capability",
                        {"instance_id": instance})
      session = self.json("POST", "/api/app-chat-embeds/session",
                          {"instance_id": instance},
                          bearer=grant["capability"])["token"]
      self._readers[chat_id] = (time.time() + 12 * 60, session)
    try:
      return self.json("GET", f"/api/chats/{chat_id}?limit={limit}", bearer=session,
                       headers={"X-Mobius-Embed-Instance": instance})
    except RuntimeError:
      self._readers.pop(chat_id, None)  # re-mint on the next poll
      raise

  # Slack, through the vault --------------------------------------------------

  def slack(self, api_method: str, params: dict | None = None, *,
            key: str, as_json: bool = False) -> dict:
    path = f"/api/keys/use/{key}/slack.com/api/{api_method}"
    if as_json:
      raw = json.dumps(params or {}).encode()
      ctype = "application/json; charset=utf-8"
    else:
      raw = urllib.parse.urlencode(params or {}).encode()
      ctype = "application/x-www-form-urlencoded"
    status, headers, payload = self.request("POST", path, raw=raw, content_type=ctype)
    lower = {k.lower(): v for k, v in headers.items()}
    if lower.get("x-vault-denied") or status in (401, 403, 404) and b"vault" in payload.lower():
      label = "app-level token" if key.startswith("slack-app-") else "bot token"
      raise VaultDenied(f"The bot's {label} isn't added or allowed yet.")
    if status == 429:
      raise SlackError("ratelimited")
    if status >= 400:
      raise SlackError(f"{api_method} HTTP {status}: {payload[:200]!r}")
    data = json.loads(payload or b"{}")
    if not data.get("ok"):
      raise SlackError(f"{api_method}: {data.get('error')}")
    return data


class State:
  """One bot's state that must survive between runs (threads and owed replies)."""

  def __init__(self, path: Path):
    self.path = path
    try:
      self.data = json.loads(path.read_text())
    except (OSError, ValueError):
      self.data = {}
    self.data.setdefault("threads", {})
    self.data.setdefault("seen", [])
    self.data.setdefault("activity", [])

  def save(self) -> None:
    tmp = self.path.with_suffix(".tmp")
    tmp.write_text(json.dumps(self.data, indent=1))
    os.replace(tmp, self.path)

  @property
  def threads(self) -> dict:
    return self.data["threads"]

  def seen(self, key: str) -> bool:
    if key in self.data["seen"]:
      return True
    self.data["seen"] = (self.data["seen"] + [key])[-SEEN_KEEP:]
    return False

  def log(self, **entry) -> None:
    entry["at"] = int(time.time())
    self.data["activity"] = ([entry] + self.data["activity"])[:ACTIVITY_KEEP]


class Bot:
  """One running Slack bot: its tokens, its threads and its own access list."""

  def __init__(self, api: Mobius, state: State, slack_app: str, *, origin: str = "",
               name: str = ""):
    self.api = api
    self.state = state
    self.slack_app = slack_app            # Slack's app id, e.g. A0123456789
    self.name = name
    self.bot_key = bot_key(slack_app)
    self.app_key = app_key(slack_app)
    self.access_file = f"access-{slack_app}.json"
    self.requests_file = f"requests-{slack_app}.json"
    self.status_file = f"status-{slack_app}.json"
    self.origin = origin.rstrip("/")
    self.bot_user = ""
    self.bot_name = ""
    self.team_name = ""
    self.status = {"state": "starting"}
    self.locks: dict[str, asyncio.Lock] = {}
    self.watchers: dict[str, asyncio.Task] = {}
    self.inflight: set[asyncio.Task] = set()
    self._users: dict[str, tuple[float, dict]] = {}
    self._channels: dict[str, tuple[float, str]] = {}

  # Slack helpers --------------------------------------------------------------

  async def slack(self, method: str, params: dict | None = None, *, app_level: bool = False,
                  as_json: bool = False) -> dict:
    key = self.app_key if app_level else self.bot_key
    return await asyncio.to_thread(self.api.slack, method, params, key=key, as_json=as_json)

  async def whoami(self) -> None:
    info = await self.slack("auth.test")
    self.bot_user = info.get("user_id", "")
    self.bot_name = info.get("user", "")
    self.team_name = info.get("team", "")

  async def user(self, uid: str) -> dict:
    hit = self._users.get(uid)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
      return hit[1]
    try:
      data = (await self.slack("users.info", {"user": uid})).get("user") or {}
    except SlackError:  # e.g. no users:read: carry on, known by Slack ID only
      data = {"id": uid}
    self._users[uid] = (time.time(), data)
    return data

  async def where(self, msg: core.Incoming) -> str:
    if msg.is_dm:
      return f"a direct message to the {self.name or self.bot_name or 'Slack'} bot"
    hit = self._channels.get(msg.channel)
    if not hit or time.time() - hit[0] > CACHE_SECONDS:
      try:
        name = (await self.slack("conversations.info", {"channel": msg.channel}))["channel"]["name"]
      except (SlackError, KeyError):
        name = msg.channel
      hit = (time.time(), name)
      self._channels[msg.channel] = hit
    return f"#{hit[1]}"

  async def access(self) -> dict | None:
    """The owner's decisions for this bot, read fresh for every message so a
    change takes effect at once. None when they can't be read: nobody gets in."""
    data = await asyncio.to_thread(self.api.storage, self.access_file)
    return data if isinstance(data, dict) else None

  async def record_request(self, user: dict, where: str, msg: core.Incoming) -> None:
    """Add or refresh this person's access request for the owner's window.

    Only this job writes the requests file; the window decides by writing the
    bot's access file, so the two never race. The owner hears about a new
    request once, and again only if it is still undecided a day later. The
    message gets a waiting reaction everyone can see, and its place is kept
    so the mark can come off once the owner decides."""
    requests = self.state.data.setdefault("requests", {})
    who = core.person(user)
    now = int(time.time())
    entry = requests.get(who["id"]) or {"first_at": now, "count": 0, "notified_at": 0}
    if entry.get("resolved"):  # asked before, decided, and now neither again
      entry = {"first_at": now, "count": 0, "notified_at": 0}
    waiting = (entry.get("waiting") or []) + [
      {"channel": msg.channel, "ts": msg.ts, "thread_ts": msg.thread_ts, "dm": msg.is_dm}]
    entry.update(who, last_at=now, where=where, count=entry["count"] + 1,
                 waiting=waiting[-WAITING_KEEP:])
    requests[who["id"]] = entry
    notify = now - entry.get("notified_at", 0) > REQUEST_RENOTIFY_SECONDS
    if notify:
      entry["notified_at"] = now
    self.state.save()
    await self.react(True, msg.channel, msg.ts, WAITING_REACTION)
    await self.publish_requests()
    if notify:
      bot = self.name or self.bot_name or "your Slack bot"
      await asyncio.to_thread(self.api.request, "POST", "/api/notifications/send", {
        "title": f"{bot}: access request",
        "body": f"{who['name']} asked to use {bot} in {where}. Allow or block them in Slack Bot Maker.",
        "source_type": "app", "source_id": str(self.api.app_id),
        "target": f"/shell/?app={self.api.app_id}",
        "tag": f"slack-access.{self.slack_app}.{who['id']}",
      })

  async def publish_requests(self) -> None:
    requests = self.state.data.get("requests") or {}
    await asyncio.to_thread(
      self.api.request, "PUT", f"/api/storage/apps/{self.api.app_id}/{self.requests_file}",
      {"requests": [r for r in requests.values() if not r.get("resolved")],
       "updated_at": int(time.time())})

  async def settle_requests(self) -> None:
    """Pass on the owner's answer: an allowed person gets a direct message from
    the bot, a blocked one hears nothing; either way the waiting mark comes off."""
    requests = self.state.data.get("requests") or {}
    open_ids = [uid for uid, r in requests.items() if not r.get("resolved")]
    if not open_ids:
      return
    decisions = await self.access()
    if decisions is None:
      return
    allowed, blocked = core.allowed_ids(decisions), core.blocked_ids(decisions)
    changed = False
    for uid in open_ids:
      if uid not in allowed and uid not in blocked:
        continue
      entry = requests[uid]
      entry["resolved"] = "allowed" if uid in allowed else "blocked"
      changed = True
      self.state.save()  # never tell anyone twice, even if posting fails below
      for place in entry.get("waiting") or []:
        await self.react(False, place["channel"], place["ts"], WAITING_REACTION)
      if entry["resolved"] == "allowed":  # a decline is not announced
        notice = {"channel": uid, "text": core.ACCESS_GRANTED}
        try:
          await self.slack("chat.postMessage", notice, as_json=True)
        except SlackError as exc:
          self.state.log(user=uid, where=uid, outcome="access notice failed",
                         detail=str(exc)[:200])
      self.state.log(user=uid, name=entry.get("name"), where=entry.get("where"),
                     outcome=entry["resolved"])
    if changed:
      self.state.save()
      await self.publish_requests()

  async def post(self, channel: str, thread_ts: str, markdown: str) -> None:
    for part in core.split_markdown(markdown) or ["(empty reply)"]:
      await self.slack("chat.postMessage", {
        "channel": channel, "thread_ts": thread_ts,
        "text": core.fallback_text(part),
        "blocks": [{"type": "markdown", "text": part}],
        "unfurl_links": False,
      }, as_json=True)

  async def react(self, add: bool, channel: str, ts: str, name: str = "eyes") -> None:
    try:
      await self.slack("reactions.add" if add else "reactions.remove",
                       {"channel": channel, "timestamp": ts, "name": name})
    except (SlackError, VaultDenied):
      pass  # a reaction is a courtesy, never a reason to fail the turn

  def chat_link(self, chat_id: str) -> str:
    return f"{self.origin}/shell/?chat={chat_id}" if self.origin else ""

  # Events ---------------------------------------------------------------------

  async def on_event(self, payload: dict) -> None:
    msg = core.parse_event(payload, self.bot_user)
    if msg is None:
      return
    if self.state.seen(f"{msg.channel}:{msg.ts}"):
      return  # Slack retried, or delivered the same message twice
    scope = msg.scope(self.slack_app)
    known = scope in self.state.threads
    if not core.wants_turn(msg, known):
      return
    user = await self.user(msg.user)
    decisions = await self.access()
    if decisions is None:
      access = core.Access(False, CHECK_FAILED)
    else:
      asked = (self.state.data.get("requests") or {}).get(msg.user) or {}
      pending = bool(asked) and not asked.get("resolved")
      access = core.decide_access(user, decisions, requested=pending)
    if not access.allowed:
      where = await self.where(msg)
      if access.request:
        await self.record_request(user, where, msg)
      self.state.log(user=msg.user, name=core.display_name(user), where=where,
                     outcome="refused", detail=access.reason or "bot or deactivated user")
      self.state.save()
      if access.reason == CHECK_FAILED:  # a fault, not a decision: say so
        await self.post(msg.channel, msg.thread_ts, CHECK_FAILED)
      return
    lock = self.locks.setdefault(scope, asyncio.Lock())
    async with lock:
      await self.forward(msg, user, scope)

  async def forward(self, msg: core.Incoming, user: dict, scope: str) -> None:
    names = {}
    for uid in {m for m in core._MENTION.findall(msg.text) if m != self.bot_user}:
      try:
        names[uid] = core.display_name(await self.user(uid))
      except SlackError:
        pass
    text = core.clean_text(msg.text, self.bot_user, names)
    where = await self.where(msg)
    content = core.agent_message(msg, user, where, text)
    await self.react(True, msg.channel, msg.ts)
    thread = self.state.threads.get(scope)
    since = int(time.time() * 1000) - 1000
    cid = str(uuid.uuid4())
    try:
      if thread is None:
        label = f"{self.name or self.bot_name} · {where} · {core.display_name(user)}"[:120]
        title = (f"Slack: {text}" if text else "Slack request")[:80]
        started = await asyncio.to_thread(self.api.json, "POST", "/api/app-chats/start", {
          "scope": scope, "scope_label": label, "title": title,
          "system_prompt": core.system_prompt(self.name or self.bot_name),
          "owner_visible": True, "content": content, "cid": cid,
        })
        chat_id = started.get("chat_id")
        if not chat_id:
          raise RuntimeError(f"no chat started: {started}")
        thread = {"chat_id": chat_id, "channel": msg.channel,
                  "thread_ts": msg.thread_ts, "posted": []}
        self.state.threads[scope] = thread
      else:
        await asyncio.to_thread(self.api.json, "POST",
                                f"/api/chats/{thread['chat_id']}/messages",
                                {"content": content, "cid": cid})
    except Exception as exc:  # noqa: BLE001 - tell the sender, keep running
      await self.react(False, msg.channel, msg.ts)
      self.state.log(user=msg.user, where=where, outcome="failed", detail=str(exc)[:200])
      self.state.save()
      await self.post(msg.channel, msg.thread_ts,
                      "Möbius couldn't take this request right now. Please try again shortly.")
      return
    thread.setdefault("pending", []).append({"ts": msg.ts})
    if not thread.get("watching"):
      thread["since"] = since  # a follow-up joins the answer already owed
    thread["watching"] = True
    self.state.log(user=msg.user, name=core.display_name(user), where=where,
                   chat_id=thread["chat_id"], outcome="sent")
    self.state.save()
    self.watch(scope)

  # Replies ----------------------------------------------------------------------

  def watch(self, scope: str) -> None:
    task = self.watchers.get(scope)
    if task and not task.done():
      return
    self.watchers[scope] = asyncio.create_task(self.follow(scope))

  async def follow(self, scope: str) -> None:
    """Post the chat's answers into the thread until it is idle and answered."""
    thread = self.state.threads[scope]
    chat_id = thread["chat_id"]
    started = last_busy = time.time()
    failures = 0
    while time.time() - started < GIVE_UP_SECONDS:
      await asyncio.sleep(POLL_SECONDS)
      try:
        chat = await asyncio.to_thread(self.api.read_chat, chat_id)
        failures = 0
      except Exception as exc:  # noqa: BLE001 - transient unless it persists
        failures += 1
        if failures == READ_FAILURES_BEFORE_GIVING_UP:
          self.state.log(where=thread["channel"], chat_id=chat_id, outcome="read failed",
                         detail=f"{type(exc).__name__}: {str(exc)[:200]}")
          await self.finish(scope, "Möbius is working on this, but the bot can't read "
                            "the answer back." + self.link_suffix(chat_id))
          return
        continue
      if not core.chat_is_idle(chat) or chat.get("pending_question_id"):
        last_busy = time.time()  # working, or waiting on the owner's card
      if not core.chat_is_idle(chat):
        continue
      posted = set(thread.get("posted") or [])
      reply = core.finished_reply(chat, int(thread.get("since") or 0), posted)
      if reply is None:
        if time.time() - last_busy > NO_ANSWER_SECONDS:
          await self.finish(scope, "Möbius finished without a written answer."
                            + self.link_suffix(chat_id))
          return
        continue
      text = reply.text or "(no written answer)"
      if reply.asks_owner or chat.get("pending_question_id"):
        text += ("\n\n_Waiting for the Möbius owner to answer a question in Möbius._"
                 + self.link_suffix(chat_id))
      thread["posted"] = (list(posted) + [reply.message_id])[-50:]
      if reply.asks_owner or chat.get("pending_question_id"):
        await self.post(thread["channel"], thread["thread_ts"], text)
        thread["since"] = int(time.time() * 1000) - 1000
        self.state.save()
        continue  # the owner's answer starts another turn; keep following it
      await self.finish(scope, text)
      return
    await self.finish(scope, "Stopped waiting for Möbius to answer." + self.link_suffix(chat_id))

  def link_suffix(self, chat_id: str) -> str:
    link = self.chat_link(chat_id)
    return f" [Open in Möbius]({link})" if link else ""

  async def finish(self, scope: str, text: str) -> None:
    thread = self.state.threads[scope]
    try:
      await self.post(thread["channel"], thread["thread_ts"], text)
      self.state.data["answered"] = int(self.state.data.get("answered") or 0) + 1
    except (SlackError, VaultDenied) as exc:
      self.state.log(where=thread["channel"], outcome="reply failed", detail=str(exc)[:200])
    for item in thread.get("pending") or []:
      await self.react(False, thread["channel"], item["ts"])
    thread["pending"] = []
    thread["watching"] = False
    self.state.save()

  def resume(self) -> None:
    for scope, thread in self.state.threads.items():
      if thread.get("watching"):
        self.watch(scope)

  def stop_watchers(self) -> None:
    for task in self.watchers.values():
      task.cancel()


# Status shown in the app's window --------------------------------------------

def running_version() -> str:
  """The version of the code this job is actually running (its own manifest)."""
  try:
    return json.loads((Path(__file__).resolve().parent / "mobius.json").read_text()).get("version", "")
  except (OSError, ValueError):
    return ""


VERSION = running_version()


def write_status(bot: Bot, **status) -> None:
  status["updated_at"] = int(time.time())
  status["version"] = VERSION
  if bot.bot_name or bot.team_name:
    status.setdefault("bot", {"name": bot.bot_name, "team": bot.team_name})
  status["threads"] = len(bot.state.threads)
  status["answered"] = int(bot.state.data.get("answered") or 0)
  status["activity"] = bot.state.data["activity"][:ACTIVITY_KEEP]
  try:
    bot.api.request("PUT", f"/api/storage/apps/{bot.api.app_id}/{bot.status_file}", status)
  except Exception:  # noqa: BLE001 - the window is informational
    pass


async def socket_loop(bot: Bot, deadline: float, connect=None) -> None:
  """Hold the Socket Mode connection, reconnecting until the run's deadline."""
  if connect is None:
    from websockets.asyncio.client import connect  # noqa: PLW0621
  backoff = 1
  while time.time() < deadline:
    try:
      opened = await bot.slack("apps.connections.open", app_level=True)
      async with connect(opened["url"], ping_interval=30, open_timeout=20,
                         max_size=4 * 1024 * 1024) as ws:
        backoff = 1
        while time.time() < deadline:
          try:
            raw = await asyncio.wait_for(ws.recv(), timeout=max(1, deadline - time.time()))
          except asyncio.TimeoutError:
            return
          envelope = json.loads(raw)
          if envelope.get("envelope_id"):
            await ws.send(json.dumps({"envelope_id": envelope["envelope_id"]}))
          kind = envelope.get("type")
          if kind == "hello":
            bot.status = {"state": "connected", "since": int(time.time())}
            await asyncio.to_thread(write_status, bot, **bot.status)
          elif kind == "disconnect":
            break
          elif kind == "events_api":
            task = asyncio.create_task(guard(bot, envelope.get("payload") or {}))
            bot.inflight.add(task)
            task.add_done_callback(bot.inflight.discard)
    except VaultDenied:
      raise
    except Exception as exc:  # noqa: BLE001 - reconnect after any socket failure
      bot.status = {"state": "reconnecting", "detail": str(exc)[:200]}
      write_status(bot, **bot.status)
      await asyncio.sleep(min(backoff, 60))
      backoff *= 2


async def heartbeat(bot: Bot) -> None:
  """Refresh the window's status each minute so a stopped bot shows as stopped."""
  while True:
    await asyncio.sleep(HEARTBEAT_SECONDS)
    await asyncio.to_thread(write_status, bot, **bot.status)


async def watch_decisions(bot: Bot) -> None:
  """Pass the owner's Allow/Block on to the people waiting for it."""
  while True:
    await asyncio.sleep(DECISION_POLL_SECONDS)
    try:
      await bot.settle_requests()
    except Exception as exc:  # noqa: BLE001 - try again on the next round
      bot.state.log(outcome="error", detail=f"settling requests: {str(exc)[:200]}")


async def guard(bot: Bot, payload: dict) -> None:
  try:
    await bot.on_event(payload)
  except Exception as exc:  # noqa: BLE001 - one bad event never ends the bot
    bot.state.log(outcome="error", detail=f"{type(exc).__name__}: {str(exc)[:200]}")
    bot.state.save()


async def run_bot(bot: Bot, deadline: float, connect=None) -> None:
  """Keep one bot connected until the deadline. Missing or refused tokens are
  shown in the window and tried again every couple of minutes."""
  while time.time() < deadline:
    try:
      await bot.whoami()
      await bot.slack("apps.connections.open", app_level=True)  # proves the app key
    except (VaultDenied, SlackError) as exc:
      write_status(bot, state="needs_keys" if isinstance(exc, VaultDenied) else "error",
                   detail=str(exc)[:200])
      await asyncio.sleep(min(KEY_RETRY_SECONDS, max(1, deadline - time.time())))
      continue
    bot.status = {"state": "connecting"}
    write_status(bot, **bot.status)
    bot.resume()
    beat = asyncio.create_task(heartbeat(bot))
    decisions = asyncio.create_task(watch_decisions(bot))
    try:
      await socket_loop(bot, deadline, connect)
      return
    except VaultDenied as exc:  # a token was removed while running
      write_status(bot, state="needs_keys", detail=str(exc)[:200])
      await asyncio.sleep(min(KEY_RETRY_SECONDS, max(1, deadline - time.time())))
    finally:
      beat.cancel()
      decisions.cancel()


# Scheduled posters --------------------------------------------------------------

class PostProblem(Exception):
  """A post that couldn't go out, in words for the owner."""


class Poster:
  """One scheduled poster: works out when it is due and posts to every place
  the owner picked. What it already handled is kept in the job's state
  folder and marked before posting, so a crash never posts twice."""

  def __init__(self, api: Mobius, state_dir: Path, slack_app: str, origin: str = ""):
    self.api = api
    self.slack_app = slack_app
    self.key = bot_key(slack_app)
    self.path = state_dir / f"poster-{slack_app}.json"
    self.status_file = f"poster-{slack_app}.json"
    self.origin = origin.rstrip("/")
    self.task: asyncio.Task | None = None

  def load(self) -> dict:
    try:
      data = json.loads(self.path.read_text())
      return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
      return {}

  def save(self, data: dict) -> None:
    tmp = self.path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1))
    os.replace(tmp, self.path)

  def busy(self) -> bool:
    return self.task is not None and not self.task.done()

  def tick(self, entry: dict, now: float | None = None) -> None:
    """Start a post if one is owed and none is under way."""
    if self.busy():
      return
    poster = entry.get("poster") or {}
    done = self.load()
    due = core.poster_due(poster, time.time() if now is None else now, done)
    if not due:
      return
    reason, stamp = due
    if reason == "now":
      done["now_ms"] = int(stamp)
    else:
      done["slot"] = stamp
    self.save(done)
    name = ((entry.get("manifest") or {}).get("display_information") or {}).get("name") or self.slack_app
    self.task = asyncio.create_task(self.post(poster, reason, stamp, name))

  async def slack(self, method: str, params: dict, *, as_json: bool = False) -> dict:
    return await asyncio.to_thread(self.api.slack, method, params, key=self.key, as_json=as_json)

  async def post(self, poster: dict, reason: str, stamp: float, name: str) -> dict:
    record: dict = {"reason": reason, "results": []}
    targets = [t for t in poster.get("targets") or [] if isinstance(t, dict) and t.get("id")]
    try:
      if poster.get("mode") == "agent":
        text = await self.write_with_agent(poster, name, targets, record)
      else:
        text = str(poster.get("text") or "").strip()
      if not text:
        raise PostProblem("There was nothing to post.")
      for target in targets:
        record["results"].append(await self.send(target, text))
    except PostProblem as exc:
      record["error"] = str(exc)
    except VaultDenied:
      record["error"] = "Its bot token isn't added or allowed. Install it in Slack again from its page."
    except Exception as exc:  # noqa: BLE001 - recorded for the owner, never fatal
      record["error"] = f"Something went wrong: {type(exc).__name__}: {str(exc)[:200]}"
    record["at"] = int(time.time())
    await asyncio.to_thread(self.publish, record)
    failed = [r for r in record["results"] if not r.get("ok")]
    if record.get("error") or failed:
      body = record.get("error") or "Didn't reach " + ", ".join(
        f"{r['name']} ({r['detail']})" for r in failed) + "."
      await asyncio.to_thread(self.api.request, "POST", "/api/notifications/send", {
        "title": f"{name} didn't post" if record.get("error") else f"{name} posted only partly",
        "body": body[:900],
        "source_type": "app", "source_id": str(self.api.app_id),
        "target": f"/shell/?app={self.api.app_id}",
        "tag": f"slack-poster.{self.slack_app}",
      })
    return record

  async def send(self, target: dict, text: str) -> dict:
    label = core.target_label(target)
    channel = str(target["id"])
    try:
      if target.get("type") == "person":
        channel = (await self.slack("conversations.open", {"users": channel}))["channel"]["id"]
      for part in core.split_markdown(text):
        await self.slack("chat.postMessage", {
          "channel": channel, "text": core.fallback_text(part),
          "blocks": [{"type": "markdown", "text": part}], "unfurl_links": False,
        }, as_json=True)
    except SlackError as exc:
      return {"id": target["id"], "name": label, "ok": False, "detail": core.post_problem(str(exc))}
    except (KeyError, TypeError):
      return {"id": target["id"], "name": label, "ok": False, "detail": "Slack answered unexpectedly"}
    return {"id": target["id"], "name": label, "ok": True}

  async def write_with_agent(self, poster: dict, name: str, targets: list, record: dict) -> str:
    """Ask Möbius for this post in a new chat and wait for its answer."""
    when = datetime.now(core._zone(poster.get("tz"))).strftime("%A %-d %B %Y, %H:%M")
    since = int(time.time() * 1000) - 1000
    started = await asyncio.to_thread(self.api.json, "POST", "/api/app-chats/start", {
      "scope": f"poster:{self.slack_app}:{since}",
      "scope_label": f"{name} · scheduled post",
      "title": f"{name}: scheduled post"[:80],
      "system_prompt": core.poster_system_prompt(name),
      "owner_visible": True,
      "content": core.poster_request(str(poster.get("prompt") or ""), targets, when),
      "cid": str(uuid.uuid4()),
    })
    chat_id = started.get("chat_id")
    if not chat_id:
      raise PostProblem("Möbius couldn't start writing the post.")
    record["chat_id"] = chat_id
    began = last_busy = time.time()
    while time.time() - began < POSTER_AGENT_SECONDS:
      await asyncio.sleep(POLL_SECONDS)
      try:
        chat = await asyncio.to_thread(self.api.read_chat, chat_id)
      except Exception:  # noqa: BLE001 - transient; the deadline bounds it
        continue
      if not core.chat_is_idle(chat):
        last_busy = time.time()
        continue
      if chat.get("pending_question_id"):
        raise PostProblem("Möbius asked you a question instead of writing the post. Answer it in Möbius, or make the instructions clearer.")
      reply = core.finished_reply(chat, since, set())
      if reply is None:
        if time.time() - last_busy > NO_ANSWER_SECONDS:
          raise PostProblem("Möbius finished without writing the post.")
        continue
      if reply.asks_owner:
        raise PostProblem("Möbius asked you a question instead of writing the post. Answer it in Möbius, or make the instructions clearer.")
      text = reply.text.strip()
      if text.upper().startswith(core.POSTER_SKIP):
        raise PostProblem(f"Möbius skipped it: {text[len(core.POSTER_SKIP):].strip() or 'no reason given'}")
      return text
    raise PostProblem("Möbius took too long to write the post.")

  def publish(self, record: dict) -> None:
    done = self.load()
    done["history"] = ([record] + list(done.get("history") or []))[:POSTER_KEEP]
    self.save(done)
    status = {
      "updated_at": int(time.time()), "version": VERSION, "origin": self.origin,
      "last": record, "history": done["history"], "handled_now": int(done.get("now_ms") or 0),
    }
    try:
      self.api.request("PUT", f"/api/storage/apps/{self.api.app_id}/{self.status_file}", status)
    except Exception:  # noqa: BLE001 - the window is informational
      pass


def wanted_bots(bots) -> dict[str, str]:
  """Slack app id -> bot name for every bot the owner switched on."""
  wanted = {}
  for entry in bots if isinstance(bots, list) else []:
    if not isinstance(entry, dict) or not entry.get("run") or entry.get("kind") == "poster":
      continue
    slack_app = str(entry.get("appId") or "")
    if not slack_app.isalnum():
      continue
    name = ((entry.get("manifest") or {}).get("display_information") or {}).get("name") or ""
    wanted[slack_app] = name
  return wanted


class Supervisor:
  """Starts a task per bot the owner switched on and stops it when switched off."""

  def __init__(self, api: Mobius, state_dir: Path, origin: str, deadline: float, connect=None):
    self.api = api
    self.state_dir = state_dir
    self.origin = origin
    self.deadline = deadline
    self.connect = connect
    self.running: dict[str, tuple[Bot, asyncio.Task]] = {}
    self.posters: dict[str, Poster] = {}

  def start(self, slack_app: str, name: str) -> None:
    state = State(self.state_dir / f"bot-{slack_app}.json")
    bot = Bot(self.api, state, slack_app, origin=self.origin, name=name)
    task = asyncio.create_task(run_bot(bot, self.deadline, self.connect))
    self.running[slack_app] = (bot, task)

  async def stop(self, slack_app: str, *, state: str = "stopped", detail: str = "") -> None:
    bot, task = self.running.pop(slack_app)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)
    if bot.inflight:  # let requests already taken reach Möbius
      await asyncio.wait(bot.inflight, timeout=60)
    bot.stop_watchers()
    bot.state.save()
    write_status(bot, state=state, detail=detail)

  async def sync(self) -> None:
    """Match the running bots to the owner's list. An unreadable list changes
    nothing, so a storage hiccup never stops a bot that is working."""
    bots = await asyncio.to_thread(self.api.storage, BOTS_FILE)
    if bots is None:
      return
    self.tick_posters(bots)
    wanted = wanted_bots(bots)
    for slack_app in list(self.running):
      if slack_app not in wanted:
        await self.stop(slack_app)
    for slack_app, name in wanted.items():
      if slack_app in self.running:
        bot, task = self.running[slack_app]
        bot.name = name
        if task.done():  # finished early; start it again within this run
          self.running.pop(slack_app)
          self.start(slack_app, name)
      else:
        self.start(slack_app, name)

  def tick_posters(self, bots) -> None:
    for entry in bots if isinstance(bots, list) else []:
      if not isinstance(entry, dict) or entry.get("kind") != "poster":
        continue
      slack_app = str(entry.get("appId") or "")
      if not slack_app.isalnum():
        continue
      poster = self.posters.get(slack_app)
      if poster is None:
        poster = self.posters[slack_app] = Poster(self.api, self.state_dir, slack_app, self.origin)
      try:
        poster.tick(entry)
      except Exception:  # noqa: BLE001 - one bad poster never stops the others
        pass

  def posting(self) -> bool:
    return any(p.busy() for p in self.posters.values())

  async def finish_posts(self) -> None:
    tasks = [p.task for p in self.posters.values() if p.busy()]
    if tasks:
      await asyncio.wait(tasks, timeout=POSTER_AGENT_SECONDS + 60)

  async def run(self) -> int:
    await self.sync()
    if not self.running and not self.posting():
      return 0  # nothing to run; the next minute's tick looks again
    while time.time() < self.deadline:
      await asyncio.sleep(min(BOTS_POLL_SECONDS, max(0.01, self.deadline - time.time())))
      await self.sync()
      if not self.running and not self.posting():
        return 0
    for slack_app in list(self.running):
      await self.stop(slack_app, state="restarting",
                      detail="Reconnecting with a fresh run; replies in progress continue.")
    await self.finish_posts()
    return 0


def main() -> int:
  app_id = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("APP_ID", "")
  api = Mobius(os.environ.get("API_BASE_URL", "http://localhost:8000"),
               os.environ["APP_TOKEN"], app_id)
  state_dir = Path(os.environ.get("APP_JOB_STATE_DIR") or ".")
  try:
    origin = api.json("GET", f"/api/apps/{app_id}/job-context").get("public_origin", "")
  except Exception:  # noqa: BLE001 - links back are optional
    origin = ""
  return asyncio.run(Supervisor(api, state_dir, origin, time.time() + RUN_SECONDS).run())


if __name__ == "__main__":
  sys.exit(main())
