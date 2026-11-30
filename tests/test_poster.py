"""Scheduled posters: when they are due, and what they post, against the same
simulated Slack and Möbius as the bot runner's tests.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import sys
import time
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import runner as bridge  # noqa: E402
import runner_core as core  # noqa: E402
from test_runner import FakeApi  # noqa: E402

TZ = "Europe/Sarajevo"
APP = "APOST1"


def at(y, mo, d, h, mi, s=0):
  return datetime(y, mo, d, h, mi, s, tzinfo=ZoneInfo(TZ)).timestamp()


MON_0900 = at(2026, 11, 30, 9, 0)  # 30 Nov 2026 is a Monday


def poster(**over):
  p = {
    "enabled": True, "mode": "text", "text": "Standup time!", "prompt": "",
    "days": [1, 2, 3, 4, 5], "time": "09:00", "tz": TZ,
    "targets": [{"id": "C1", "name": "general", "type": "channel"},
                {"id": "UANA", "name": "Ana Kovač", "type": "person"}],
    "since": int((MON_0900 - 86400) * 1000),
  }
  p.update(over)
  return p


# --- when it is due ------------------------------------------------------------------

def test_it_is_due_at_its_time_on_a_chosen_day_and_not_before():
  assert core.poster_due(poster(), MON_0900 - 60, {}) is None
  assert core.poster_due(poster(), MON_0900 + 5, {}) == ("schedule", MON_0900)


def test_a_moment_already_posted_is_not_posted_again():
  assert core.poster_due(poster(), MON_0900 + 120, {"slot": MON_0900}) is None


def test_a_missed_moment_is_caught_up_for_half_an_hour_then_skipped():
  assert core.poster_due(poster(), MON_0900 + 29 * 60, {}) == ("schedule", MON_0900)
  assert core.poster_due(poster(), MON_0900 + 31 * 60, {}) is None


def test_days_not_chosen_never_post():
  sat_0900 = at(2026, 12, 5, 9, 0)
  assert core.poster_due(poster(), sat_0900 + 5, {"slot": MON_0900}) is None
  assert core.poster_due(poster(days=[6]), sat_0900 + 5, {}) == ("schedule", sat_0900)


def test_the_time_is_the_owners_time_zone_not_the_servers():
  assert core.latest_slot(poster(tz="America/New_York"), MON_0900 + 5) < MON_0900
  ny = datetime(2026, 11, 30, 9, 0, tzinfo=ZoneInfo("America/New_York")).timestamp()
  assert core.poster_due(poster(tz="America/New_York"), ny + 5, {}) == ("schedule", ny)


def test_setting_a_time_that_already_passed_today_waits_for_the_next_one():
  edited = poster(since=int((MON_0900 + 60) * 1000))
  assert core.poster_due(edited, MON_0900 + 90, {}) is None


def test_paused_or_placeless_posters_stay_quiet():
  assert core.poster_due(poster(enabled=False), MON_0900 + 5, {}) is None
  assert core.poster_due(poster(targets=[]), MON_0900 + 5, {}) is None


def test_post_now_works_even_when_paused_and_only_once():
  pressed = int((MON_0900 + 3600) * 1000)
  p = poster(enabled=False, postNowAt=pressed)
  assert core.poster_due(p, MON_0900 + 3610, {}) == ("now", pressed)
  assert core.poster_due(p, MON_0900 + 3620, {"now_ms": pressed}) is None
  assert core.poster_due(p, MON_0900 + 3600 + 11 * 60, {}) is None  # a stale press is dropped


def test_a_broken_schedule_is_never_due():
  assert core.latest_slot(poster(time="9am"), MON_0900) is None
  assert core.latest_slot(poster(days=["x", 9]), MON_0900) is None
  assert core.latest_slot(poster(tz="Not/AZone"), MON_0900) is not None  # falls back to UTC


# --- what it posts ----------------------------------------------------------------------

class PosterApi(FakeApi):
  def __init__(self):
    super().__init__()
    self.fail = {}  # channel -> Slack error code

  def slack(self, method, params=None, *, key, as_json=False):
    if method == "conversations.open":
      self.calls.append((method, params))
      return {"ok": True, "channel": {"id": "D" + params["users"]}}
    if method == "chat.postMessage" and params["channel"] in self.fail:
      self.calls.append((method, params))
      raise bridge.SlackError(f"chat.postMessage: {self.fail[params['channel']]}")
    return super().slack(method, params, key=key, as_json=as_json)

  def status(self):
    saved = [b for m, p, b in self.mobius if m == "PUT" and p.endswith(f"/poster-{APP}.json")]
    return saved[-1] if saved else None


def run_post(api, tmp_path, p, reason="schedule", stamp=MON_0900):
  poster_ = bridge.Poster(api, tmp_path, APP, "https://m.example")
  return asyncio.run(poster_.post(p, reason, stamp, "Standup")), poster_


def test_it_posts_the_message_to_every_channel_and_person(tmp_path):
  api = PosterApi()
  record, _ = run_post(api, tmp_path, poster())
  sent = api.posts()
  assert [s["channel"] for s in sent] == ["C1", "DUANA"]
  assert all(s["blocks"][0]["text"] == "Standup time!" for s in sent)
  assert [r["ok"] for r in record["results"]] == [True, True]
  assert api.keys_used and set(api.keys_used) == {"slack-bot-apost1"}
  assert api.status()["last"]["results"][0]["name"] == "#general"
  assert not api.pushes()  # success is quiet


def test_one_failing_place_does_not_stop_the_others_and_the_owner_hears(tmp_path):
  api = PosterApi()
  api.fail["C1"] = "not_in_channel"
  record, _ = run_post(api, tmp_path, poster())
  assert [r["ok"] for r in record["results"]] == [False, True]
  assert "invite it" in record["results"][0]["detail"]
  push = api.pushes()[0]
  assert push["title"] == "Standup posted only partly" and "#general" in push["body"]


def test_a_missing_token_is_reported_not_raised(tmp_path):
  api = PosterApi()
  api.denied.add("slack-bot-apost1")
  record, _ = run_post(api, tmp_path, poster())
  assert "Install it in Slack again" in record["error"]
  assert api.pushes()[0]["title"] == "Standup didn't post"


def test_tick_marks_a_moment_before_posting_so_it_never_posts_twice(tmp_path):
  api = PosterApi()

  async def scenario():
    p = bridge.Poster(api, tmp_path, APP)
    entry = {"appId": APP, "kind": "poster", "poster": poster(),
             "manifest": {"display_information": {"name": "Standup"}}}
    p.tick(entry, now=MON_0900 + 5)
    await p.task
    p.tick(entry, now=MON_0900 + 65)
    assert p.task.done()
    return p

  p = asyncio.run(scenario())
  assert len(api.posts()) == 2  # one moment, two places
  assert p.load()["slot"] == MON_0900
  assert bridge.Poster(api, tmp_path, APP).load()["slot"] == MON_0900  # survives the run


def test_post_now_is_handed_back_to_the_window(tmp_path):
  api = PosterApi()
  pressed = int(time.time() * 1000)

  async def scenario():
    p = bridge.Poster(api, tmp_path, APP)
    p.tick({"appId": APP, "kind": "poster", "poster": poster(enabled=False, postNowAt=pressed)})
    await p.task

  asyncio.run(scenario())
  assert api.status()["handled_now"] == pressed
  assert api.status()["last"]["reason"] == "now"


@pytest.fixture
def quick(monkeypatch):
  monkeypatch.setattr(bridge, "POLL_SECONDS", 0.01)
  monkeypatch.setattr(bridge, "NO_ANSWER_SECONDS", 0.3)


def test_mobius_writes_the_post_when_asked_and_its_answer_is_posted(tmp_path, quick):
  api = PosterApi()

  async def scenario():
    p = bridge.Poster(api, tmp_path, APP)
    task = asyncio.create_task(p.post(poster(mode="agent", prompt="Three priorities for the week."), "schedule", MON_0900, "Kickoff"))
    while not api.chats:
      await asyncio.sleep(0.01)
    api.answer("chat-1", "**This week:** ship, test, rest.")
    return await task

  record = asyncio.run(scenario())
  start = next(b for m, path, b in api.mobius if path == "/api/app-chats/start")
  assert "Three priorities for the week." in start["content"] and "#general" in start["content"]
  assert "Kickoff" in start["system_prompt"]
  assert record["chat_id"] == "chat-1"
  assert [s["blocks"][0]["text"] for s in api.posts()] == ["**This week:** ship, test, rest."] * 2


def test_mobius_can_skip_a_post_and_nothing_is_sent(tmp_path, quick):
  api = PosterApi()

  async def scenario():
    p = bridge.Poster(api, tmp_path, APP)
    task = asyncio.create_task(p.post(poster(mode="agent", prompt="Only if there is news."), "schedule", MON_0900, "News"))
    while not api.chats:
      await asyncio.sleep(0.01)
    api.answer("chat-1", "SKIP: nothing new today")
    return await task

  record = asyncio.run(scenario())
  assert record["error"] == "Möbius skipped it: nothing new today"
  assert not api.posts()


def test_a_run_with_only_posters_ends_when_their_posts_are_done(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "BOTS_POLL_SECONDS", 0.01)
  api = PosterApi()
  api.files["bots.json"] = [{"appId": APP, "kind": "poster", "run": True,
                             "poster": poster(enabled=False, postNowAt=int(time.time() * 1000))}]
  sup = bridge.Supervisor(api, tmp_path, "", time.time() + 30)
  assert asyncio.run(sup.run()) == 0
  assert len(api.posts()) == 2
  assert not sup.running  # a poster is never started as a bot, even marked run


# --- repeating every few minutes or hours ---------------------------------------------

def every(n, unit, **over):
  return poster(repeat="interval", every=n, unit=unit, days=[1, 2, 3, 4, 5, 6, 7], **over)


def test_every_ten_minutes_lands_on_the_clock_and_posts_each_slot_once():
  p = every(10, "minutes")
  assert core.poster_due(p, MON_0900 + 7 * 60, {}) == ("schedule", MON_0900)
  assert core.poster_due(p, MON_0900 + 9 * 60, {"slot": MON_0900}) is None
  assert core.poster_due(p, MON_0900 + 10 * 60 + 3, {"slot": MON_0900}) == ("schedule", MON_0900 + 600)


def test_a_late_tick_posts_only_the_newest_slot_never_a_burst():
  p = every(10, "minutes")
  assert core.poster_due(p, MON_0900 + 25 * 60, {"slot": MON_0900 - 3600}) == ("schedule", MON_0900 + 1200)


def test_every_few_hours_counts_from_midnight():
  p = every(3, "hours")
  assert core.latest_slot(p, MON_0900 + 60) == MON_0900  # 00, 03, 06, 09…
  assert core.latest_slot(p, MON_0900 - 60) == MON_0900 - 3 * 3600


def test_only_between_hours_counts_from_the_start_and_stops_at_the_end():
  p = every(2, "hours", window={"on": True, "from": "09:30", "to": "17:30"})
  assert core.day_moments(p) == [570, 690, 810, 930, 1050]
  assert core.latest_slot(p, MON_0900) == at(2026, 11, 29, 17, 30)  # yesterday's last
  evening = at(2026, 11, 30, 20, 0)
  assert core.poster_due(p, evening, {"slot": at(2026, 11, 30, 17, 30)}) is None


def test_the_days_still_apply_to_an_interval():
  p = poster(repeat="interval", every=1, unit="hours", days=[2])  # Tuesdays only
  assert core.latest_slot(p, MON_0900) == at(2026, 11, 24, 23, 0)


def test_too_short_or_broken_intervals_never_post():
  assert core.day_moments(every(2, "minutes")) == []
  assert core.day_moments(every("", "hours")) == []
  assert core.day_moments(every(25, "hours")) == []
  assert core.day_moments(every(1, "hours", window={"on": True, "from": "17:00", "to": "09:00"})) == []
  assert core.latest_slot(every(2, "minutes"), MON_0900) is None


def test_an_old_poster_without_repeat_still_posts_once_a_day():
  assert core.day_moments({"time": "09:00"}) == [540]
