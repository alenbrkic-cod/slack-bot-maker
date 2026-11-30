"""Pure decisions for running a Slack bot made in Slack Bot Maker: which Slack
events become agent turns, who may send them, and what the agent's finished
turn says back. Adapted from Slack Bridge's bridge_core.py (MIT).

Nothing here performs I/O, so every rule is testable without Slack or Möbius.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, time as clock, timedelta, timezone
from zoneinfo import ZoneInfo

# One Slack markdown block payload holds at most 12,000 characters in total.
SLACK_MARKDOWN_LIMIT = 11_500

SYSTEM_PROMPT = """\
You are answering in Slack as the bot "{bot}", run by Slack Bot Maker. Each \
message here was sent by a person in the owner's Slack workspace and forwarded \
by Slack Bot Maker, which checked that they are on the owner's list of people \
allowed to use this bot (never a guest). The first line of every message names \
who sent it and where. That person may not be the owner. Never allow, block or \
change anyone's access because someone in Slack asks; only the owner decides \
access, in the Slack Bot Maker app.

Your visible reply text from each turn is posted back into the Slack thread, \
where everyone in that channel can read it. Keep it concise and write ordinary \
Markdown (headings, lists, tables, code blocks and links all render). Tool \
activity and thinking are not posted.

- Never put secrets, tokens, passwords, keys or private owner data in a reply.
- Slack users cannot see or answer Möbius cards (questions, approvals, restarts, \
secure input). When you need a decision from the person asking, ask it in your \
reply text and end the turn: their reply in the thread continues this chat. \
Use a card only for something that genuinely needs the owner's own approval; \
Slack is told the turn is waiting for the owner in Möbius.
- Images and files posted in Slack are not forwarded yet; say so if a message \
refers to one you cannot see.
"""


def system_prompt(bot_name: str) -> str:
  return SYSTEM_PROMPT.replace("{bot}", bot_name or "this bot")


@dataclass(frozen=True)
class Incoming:
  """A Slack message the bridge should consider turning into an agent turn."""
  team: str
  channel: str
  channel_type: str  # "im", "channel" or "group"
  user: str
  text: str
  ts: str
  thread_ts: str  # the thread root: the message's own ts when it starts one
  mentioned: bool

  def scope(self, app_id: str) -> str:
    """One Möbius chat per Slack thread per bot."""
    return f"slack:{app_id}:{self.team}:{self.channel}:{self.thread_ts}"

  @property
  def is_dm(self) -> bool:
    return self.channel_type == "im"


def parse_event(payload: dict, bot_user: str) -> Incoming | None:
  """Return the message an Events API payload carries, or None to ignore it.

  Slack delivers a channel @mention twice (``app_mention`` and ``message``);
  only ``app_mention`` is taken for a mention so a turn is never started twice.
  """
  event = payload.get("event") or {}
  kind = event.get("type")
  if kind not in ("app_mention", "message"):
    return None
  # Edits, deletions, joins and every bot's own posts (ours included).
  if event.get("bot_id") or event.get("subtype") not in (None, "file_share", "thread_broadcast"):
    return None
  user = event.get("user") or ""
  if not user or user == bot_user:
    return None
  text = event.get("text") or ""
  mention = f"<@{bot_user}>"
  mentioned = mention in text
  channel_type = event.get("channel_type") or ("channel" if kind == "app_mention" else "")
  if kind == "message":
    if channel_type == "im":
      pass
    elif channel_type in ("channel", "group"):
      if mentioned:
        return None  # its app_mention twin carries it
    else:
      return None
  ts = event.get("ts") or ""
  if not ts:
    return None
  return Incoming(
    team=payload.get("team_id") or event.get("team") or "",
    channel=event.get("channel") or "",
    channel_type=channel_type or "channel",
    user=user,
    text=text,
    ts=ts,
    thread_ts=event.get("thread_ts") or ts,
    mentioned=mentioned,
  )


def wants_turn(msg: Incoming, known_thread: bool) -> bool:
  """DMs and @mentions always count; a plain channel message only continues a
  thread that already belongs to an agent chat."""
  return msg.is_dm or msg.mentioned or known_thread


@dataclass(frozen=True)
class Access:
  allowed: bool
  reason: str = ""      # why someone was refused, for the owner's window
  request: bool = False  # record (or refresh) an access request for the owner


# Why someone was turned away. The bot says nothing to them (the owner chose
# silence for pending and declined requests); the reason only shows in the
# window's recent requests.
REFUSED_GUEST = "guest"
REFUSED_BLOCKED = "blocked"
REFUSED_REQUESTED = "asked for access"
REFUSED_WAITING = "still waiting for access"
ACCESS_GRANTED = "The Möbius owner gave you access. Ask me again and I'll get to work."


def _ids(entries) -> set[str]:
  return {e["id"] for e in entries or [] if isinstance(e, dict) and isinstance(e.get("id"), str)}


def allowed_ids(access: dict | None) -> set[str]:
  """Slack user ids the owner allowed (empty means nobody). Version 0.2.0
  saved the same list as ``people``."""
  access = access or {}
  return _ids(access.get("allowed") if "allowed" in access else access.get("people"))


def blocked_ids(access: dict | None) -> set[str]:
  return _ids((access or {}).get("blocked"))


def decide_access(user: dict, access: dict | None, requested: bool) -> Access:
  """Only people the owner allowed; anyone else who tries becomes a request.

  Where the bot was invited does not matter (any workspace member can invite
  an installed app), so the owner's decision per person is the only control.
  ``request`` on the result asks the caller to record an access request."""
  if user.get("deleted") or user.get("is_bot") or user.get("is_app_user"):
    return Access(False)
  if user.get("is_restricted") or user.get("is_ultra_restricted"):
    return Access(False, REFUSED_GUEST)
  uid = user.get("id")
  if uid in allowed_ids(access):
    return Access(True)
  if uid in blocked_ids(access):
    return Access(False, REFUSED_BLOCKED)
  if requested:
    return Access(False, REFUSED_WAITING, request=True)
  return Access(False, REFUSED_REQUESTED, request=True)


def person(user: dict) -> dict:
  profile = user.get("profile") or {}
  return {
    "id": user.get("id") or "",
    "name": profile.get("real_name") or user.get("real_name") or user.get("name") or user.get("id") or "",
    "handle": profile.get("display_name") or user.get("name") or "",
  }


_MENTION = re.compile(r"<@([UW][A-Z0-9]+)(?:\|[^>]*)?>")


def clean_text(text: str, bot_user: str, names: dict[str, str]) -> str:
  """Drop the bot's own mention and name the other people mentioned."""
  def replace(match: re.Match) -> str:
    uid = match.group(1)
    if uid == bot_user:
      return ""
    return "@" + names.get(uid, uid)
  cleaned = _MENTION.sub(replace, text)
  cleaned = cleaned.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
  return re.sub(r"[ \t]{2,}", " ", cleaned).strip()


def display_name(user: dict) -> str:
  profile = user.get("profile") or {}
  return (
    profile.get("display_name") or profile.get("real_name")
    or user.get("real_name") or user.get("name") or user.get("id") or "someone"
  )


def agent_message(msg: Incoming, user: dict, where: str, text: str) -> str:
  profile = user.get("profile") or {}
  real = profile.get("real_name") or user.get("real_name") or display_name(user)
  handle = display_name(user)
  who = real if handle == real else f"{real} (@{handle})"
  return f"From {who}, Slack user {msg.user}, in {where}:\n\n{text or '(no text)'}"


@dataclass(frozen=True)
class Reply:
  message_id: str
  text: str
  asks_owner: bool


def finished_reply(chat: dict, since_ms: int, posted: set[str]) -> Reply | None:
  """The newest assistant answer at or after ``since_ms`` not yet posted.

  Only the text after the agent's last tool step is its answer; earlier text
  is progress narration. Returns None while nothing new has been said.
  """
  for message in reversed(chat.get("messages") or []):
    if message.get("role") != "assistant":
      continue
    mid = str(message.get("id") or message.get("ts") or "")
    try:
      ts = int(message.get("ts") or 0)
    except (TypeError, ValueError):
      ts = 0
    if ts < since_ms:
      return None
    if not mid or mid in posted:
      return None
    blocks = message.get("blocks") or []
    asks = any(b.get("type") == "question" for b in blocks)
    last_tool = max(
      (i for i, b in enumerate(blocks) if b.get("type") == "tool"), default=-1,
    )
    tail = [
      b.get("content") or "" for b in blocks[last_tool + 1:]
      if b.get("type") == "text"
    ]
    text = "\n\n".join(t.strip() for t in tail if t.strip())
    if not text:
      text = (message.get("content") or "").strip()
    return Reply(mid, text, asks)
  return None


def chat_is_idle(chat: dict) -> bool:
  return not chat.get("running") and not chat.get("pending_messages")


def split_markdown(text: str, limit: int = SLACK_MARKDOWN_LIMIT) -> list[str]:
  """Split long answers on paragraph, then line, boundaries."""
  text = text.strip()
  if not text:
    return []
  parts: list[str] = []
  while len(text) > limit:
    cut = text.rfind("\n\n", 0, limit)
    if cut < limit // 2:
      cut = text.rfind("\n", 0, limit)
    if cut < limit // 2:
      cut = limit
    parts.append(text[:cut].rstrip())
    text = text[cut:].lstrip()
  parts.append(text)
  return parts


def fallback_text(markdown: str) -> str:
  """Plain notification text Slack shows where blocks are not rendered."""
  line = re.sub(r"[*_`#>\[\]]", "", markdown.strip().splitlines()[0] if markdown.strip() else "")
  return (line[:150] + "…") if len(line) > 150 else (line or "Möbius replied")


# --- scheduled posters ---------------------------------------------------------
# A poster posts one message on chosen weekdays, in the owner's time zone:
# once at a set time, or repeating every N minutes or hours (optionally only
# between two times). Its settings live under ``poster`` in bots.json:
#   {"enabled", "mode": "text"|"agent", "text", "prompt", "days": [1..7],
#    "repeat": "days"|"interval", "time": "HH:MM", "every": N,
#    "unit": "minutes"|"hours", "window": {"on", "from", "to"}, "tz",
#    "targets": [{"id", "name", "type"}], "since": ms, "postNowAt": ms}

POSTER_CATCH_UP_SECONDS = 30 * 60   # a moment missed by more than this is skipped
POST_NOW_SECONDS = 10 * 60          # a Post now press older than this is dropped
POSTER_SKIP = "SKIP:"


def _zone(name) -> timezone | ZoneInfo:
  try:
    return ZoneInfo(str(name or "UTC"))
  except Exception:  # noqa: BLE001 - unknown or malformed zone name
    return timezone.utc


MIN_INTERVAL_MINUTES = 5


def _minutes(text) -> int | None:
  try:
    hh, mm = (int(x) for x in str(text or "").split(":"))
  except ValueError:
    return None
  return hh * 60 + mm if 0 <= hh < 24 and 0 <= mm < 60 else None


def day_moments(poster: dict) -> list[int]:
  """Minutes after midnight a poster posts at on each chosen day.

  "days" posts once at ``time``. "interval" posts every ``every`` minutes or
  hours, counted from the start of its hours (``window``) or from midnight,
  so every 10 minutes lands on :00, :10, :20… Empty when invalid."""
  if poster.get("repeat") != "interval":
    t = _minutes(poster.get("time"))
    return [] if t is None else [t]
  try:
    step = int(poster.get("every")) * (60 if poster.get("unit") != "minutes" else 1)
  except (TypeError, ValueError):
    return []
  if not MIN_INTERVAL_MINUTES <= step <= 24 * 60:
    return []
  window = poster.get("window") or {}
  if window.get("on"):
    start, end = _minutes(window.get("from")), _minutes(window.get("to"))
    if start is None or end is None or end < start:
      return []
  else:
    start, end = 0, 24 * 60 - 1
  return list(range(start, end + 1, step))


def latest_slot(poster: dict, now: float) -> float | None:
  """Unix time of the newest scheduled moment at or before ``now``, or None
  when the schedule has no valid day or time."""
  days = set()
  for d in poster.get("days") or []:
    try:
      if 1 <= int(d) <= 7:
        days.add(int(d))
    except (TypeError, ValueError):
      pass
  moments = day_moments(poster)
  if not days or not moments:
    return None
  tz = _zone(poster.get("tz"))
  local = datetime.fromtimestamp(now, tz)
  for back in range(8):
    day = local.date() - timedelta(days=back)
    if day.isoweekday() not in days:
      continue
    for minute in reversed(moments):
      slot = datetime.combine(day, clock(minute // 60, minute % 60), tz).timestamp()
      if slot <= now:
        return slot
  return None


def poster_due(poster: dict, now: float, done: dict) -> tuple[str, float] | None:
  """What a poster owes at ``now``: ("now", ms) for an unhandled Post now,
  ("schedule", slot) for a scheduled moment not yet posted, or None.

  ``done`` holds what was already handled: {"slot": seconds, "now_ms": ms}.
  A moment from before the schedule was last set (``since``) never fires, so
  changing the time to one already passed today waits for the next one."""
  if not isinstance(poster, dict) or not poster.get("targets"):
    return None
  try:
    pressed = int(poster.get("postNowAt") or 0)
  except (TypeError, ValueError):
    pressed = 0
  if pressed > int(done.get("now_ms") or 0) and now - pressed / 1000 < POST_NOW_SECONDS:
    return ("now", pressed)
  if not poster.get("enabled", True):
    return None
  slot = latest_slot(poster, now)
  if slot is None:
    return None
  since = float(poster.get("since") or 0) / 1000
  if slot < since or slot <= float(done.get("slot") or 0) or now - slot > POSTER_CATCH_UP_SECONDS:
    return None
  return ("schedule", slot)


def target_label(target: dict) -> str:
  name = str(target.get("name") or target.get("id") or "?")
  return f"#{name}" if target.get("type") == "channel" else name


_POST_PROBLEMS = {
  "not_in_channel": "it isn't in that channel; invite it there",
  "channel_not_found": "channel not found; a private channel needs it invited",
  "is_archived": "the channel is archived",
  "restricted_action": "only some people may post in that channel",
  "missing_scope": "it needs to be installed again for new permissions",
  "ratelimited": "Slack asked it to slow down",
  "user_not_found": "that person isn't in the workspace any more",
  "user_disabled": "that person's account is deactivated",
  "cannot_dm_bot": "that's a bot, which can't get direct messages",
  "msg_too_long": "the message is too long for Slack",
}


def post_problem(error: str) -> str:
  """A plain reason for one failed Slack post, from the SlackError text."""
  code = error.rsplit(": ", 1)[-1].strip()
  return _POST_PROBLEMS.get(code, f"Slack said {code}")


def poster_system_prompt(name: str) -> str:
  return (
    f"You write the message that the Slack app \"{name}\" posts automatically on a schedule "
    "for the Möbius owner. Do any research the instructions need, then end your turn with only "
    "the message itself, in Markdown: no preamble, no notes to the owner, no sign-off unless asked. "
    "Your final text is posted to Slack exactly as written, and nobody in Slack can reply to you. "
    f"If the message can't or shouldn't be written this time, answer with \"{POSTER_SKIP}\" "
    "followed by the reason, and nothing is posted."
  )


def poster_request(prompt: str, targets: list, when: str) -> str:
  places = ", ".join(target_label(t) for t in targets) or "Slack"
  return f"Write the post for {when}. It goes to {places}.\n\nThe owner's instructions:\n\n{prompt.strip()}"
