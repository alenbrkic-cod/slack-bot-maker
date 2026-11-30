# Slack Bot Maker

A [Möbius](https://github.com/mobius-os/mobius) app for making Slack bots and
running them, so your Möbius agent answers people in Slack.

- **Design** a bot: name, colour and what it can do (from presets or picked
  features). New bots connect over Socket Mode, so no public address is needed.
- **Create, edit and delete** it in your workspace through Slack's app
  manifest API.
- **Run** it: a background job keeps each running bot connected to Slack and
  turns messages into agent turns, posting every answer back into its Slack
  thread. Each Slack thread is one Möbius chat.
- **Scheduled posters**: a Slack app that only posts. Write the message (or
  let your Möbius agent write it fresh each time), pick the days and time,
  and choose the channels and people it posts to. It needs just its bot token.
- **Decide who can use it**: anyone new who messages a bot shows up as a
  request with Allow / Block. Guests are never allowed. You are allowed
  automatically on your own bots.

## Setup

1. **Connect a workspace.** Generate an app configuration token under
   "Your App Configuration Tokens" on [api.slack.com/apps](https://api.slack.com/apps)
   and paste it into the key vault dialog Möbius opens. One token per
   workspace; the app can connect several.
2. **Create a bot**, then follow its steps: install it in Slack (paste the
   bot token, `xoxb-…`), get its app-level token (`xapp-…`) for Socket Mode,
   and press Run.

## How it talks to Slack

The app never holds a Slack token. Every token lives in the owner's Möbius key
vault and every Slack call is a vault borrow limited to exact Slack methods:

| Key | Used for |
| --- | --- |
| `slack-config-token` (and one per extra workspace) | `apps.manifest.*` and `auth.test` |
| `slack-bot-<app id>` | the bot's Web API calls |
| `slack-app-<app id>` | `apps.connections.open` (Socket Mode); posters don't have one |

Slack configuration tokens expire after 12 hours and apps cannot write vault
values, so when one expires the owner pastes a fresh one into the vault.
Slack also has no API for installing an app or creating app-level tokens;
the bot page opens the right Slack page and has the vault waiting for the
paste.

## Files

| File | What it is |
| --- | --- |
| `index.jsx`, `Bots.jsx`, `BotRun.jsx`, `CreatePages.jsx`, `Workspaces.jsx`, `Events.jsx` | the app's screens |
| `slack.js` | Slack manifest building and vault-borrowed Slack calls |
| `Poster.jsx` | a scheduled poster's fields, channel and people picker, and page |
| `runner.py` | the scheduled job that runs bots over Socket Mode and posts for posters |
| `runner_core.py` | pure rules: which events become turns, who may send them, how replies are formatted |
| `tests/` | runner tests against a simulated Slack and Möbius |

### Stored data (app storage, never in this repository)

- `workspaces.json`: connected workspaces (vault key name and Slack name, never a token).
- `bots.json`: each bot's Slack app ID, manifest, setup state and whether it runs.
- `access-<app>.json`: who is allowed or blocked, written by the app.
- `requests-<app>.json`, `status-<app>.json`: access requests and connection
  status, written by the runner.
- `poster-<app>.json`: a poster's last post and where it reached, written by the runner.
- The runner also keeps each bot's thread-to-chat map and owed replies in its
  job state folder.

## Development

```sh
pip install --require-hashes -r requirements.lock
pip install pytest
python3 -m pytest -q tests
```

The runner is adapted from Möbius's Slack Bridge (MIT), generalised from one
bot to several.

## License

MIT
