// Slack's side of the Bot Maker: what each ability needs, how a manifest is
// built from the owner's choices, and every Slack call. Slack calls go through
// the owner's key vault, so this app never holds the configuration token.

// Each connected workspace has its own configuration token in the vault,
// because Slack ties a configuration token to one user and one workspace.
// The first workspace keeps the original key name.
export const FIRST_KEY = 'slack-config-token'

export function nextKeyName(workspaces) {
  const taken = new Set(workspaces.map((w) => w.key))
  for (let n = 2; ; n += 1) if (!taken.has(`${FIRST_KEY}-${n}`)) return `${FIRST_KEY}-${n}`
}

const MANIFEST_METHODS = ['create', 'update', 'validate', 'export', 'delete']

export function keyRequest(key) {
  return {
    key,
    reason: 'Creates, updates and deletes your Slack bots through Slack\'s app manifest API, and reads which workspace the token belongs to.',
    sites: [{
      host: 'slack.com',
      methods: ['POST'],
      paths: [...MANIFEST_METHODS.map((m) => `/api/apps.manifest.${m}`), '/api/auth.test'],
    }],
  }
}

// Each ability the owner can switch on, with the Slack scopes and events it
// adds and a plain reason shown beside them.
export const ABILITIES = [
  {
    id: 'mentions',
    title: 'Answer @mentions',
    why: 'Hears messages that mention the bot in channels it was invited to.',
    scopes: ['app_mentions:read'],
    events: ['app_mention'],
  },
  {
    id: 'dms',
    title: 'Answer direct messages',
    why: 'People can message the bot one-to-one from its Messages tab.',
    scopes: ['im:history'],
    events: ['message.im'],
    dmTab: true,
  },
  {
    id: 'threads',
    title: 'Follow threads without a new @mention',
    why: 'Reads replies in channels it\'s in, so a conversation can carry on.',
    scopes: ['channels:history', 'groups:history'],
    events: ['message.channels', 'message.groups'],
  },
  {
    id: 'people',
    title: 'Know who is asking',
    why: 'Looks up names, and whether someone is a guest or another bot.',
    scopes: ['users:read'],
    events: [],
  },
  {
    id: 'channels',
    title: 'Know what kind of channel it\'s in',
    why: 'Tells public channels, private channels and DMs apart.',
    scopes: ['channels:read', 'groups:read'],
    events: [],
  },
  {
    id: 'react',
    title: 'React while working',
    why: 'Adds an emoji reaction, such as 👀, so people see it picked the message up.',
    scopes: ['reactions:write'],
    events: [],
  },
]

export const BASE_SCOPE = { scope: 'chat:write', why: 'Posts the bot\'s replies.' }

export const PRESETS = [
  {
    id: 'bridge',
    title: 'Möbius agent',
    blurb: 'Talks to your Möbius from Slack. Everything Slack Bridge uses.',
    abilities: ['mentions', 'dms', 'threads', 'people', 'channels', 'react'],
  },
]

// What the Möbius runner uses beyond hearing messages: names for access
// requests, channel names, and the waiting reaction. Without them it still
// answers, but shows people by Slack ID.
export const RUNNER_ABILITIES = ['people', 'channels', 'react']

export function runnerGaps(manifest) {
  const have = new Set(manifest?.oauth_config?.scopes?.bot || [])
  return ABILITIES.filter((a) => RUNNER_ABILITIES.includes(a.id) && a.scopes.some((s) => !have.has(s)))
}

export function withRunnerScopes(manifest) {
  const have = manifest?.oauth_config?.scopes?.bot || []
  const add = ABILITIES.filter((a) => RUNNER_ABILITIES.includes(a.id)).flatMap((a) => a.scopes)
  const oauth = manifest?.oauth_config || {}
  return { ...manifest, oauth_config: { ...oauth, scopes: { ...(oauth.scopes || {}), bot: [...new Set([...have, ...add])] } } }
}

// "Pick features" starts from the smallest bot that can still be talked to.
export const SCRATCH_ABILITIES = ['mentions']

export const COLORS = ['#4A154B', '#1D4ED8', '#0F766E', '#B45309', '#BE123C', '#334155']

// Events the owner can subscribe to, with the scope each needs (from Slack's
// event reference). Bot events reach the bot; workspace events are sent on
// behalf of the person who installs it (Slack's "user events") and need the
// same scopes as user scopes. botOnly events can't be user events.
export const EVENTS = [
  { id: 'app_mention', title: 'Someone @mentions it', scopes: ['app_mentions:read'], botOnly: true },
  { id: 'app_home_opened', title: 'Someone opens its App Home', scopes: [], botOnly: true },
  { id: 'message.channels', title: 'Message in a public channel', scopes: ['channels:history'] },
  { id: 'message.groups', title: 'Message in a private channel', scopes: ['groups:history'] },
  { id: 'message.im', title: 'Direct message', scopes: ['im:history'] },
  { id: 'message.mpim', title: 'Group direct message', scopes: ['mpim:history'] },
  { id: 'reaction_added', title: 'Reaction added', scopes: ['reactions:read'] },
  { id: 'reaction_removed', title: 'Reaction removed', scopes: ['reactions:read'] },
  { id: 'member_joined_channel', title: 'Someone joins a channel', scopes: ['channels:read', 'groups:read'] },
  { id: 'member_left_channel', title: 'Someone leaves a channel', scopes: ['channels:read', 'groups:read'] },
  { id: 'channel_created', title: 'Channel created', scopes: ['channels:read'] },
  { id: 'channel_rename', title: 'Channel renamed', scopes: ['channels:read'] },
  { id: 'team_join', title: 'New person joins the workspace', scopes: ['users:read'] },
  { id: 'user_change', title: 'Someone updates their profile', scopes: ['users:read'] },
  { id: 'file_shared', title: 'File shared', scopes: ['files:read'] },
  { id: 'pin_added', title: 'Message pinned', scopes: ['pins:read'] },
  { id: 'emoji_changed', title: 'Custom emoji changed', scopes: ['emoji:read'] },
]
export const USER_EVENTS = EVENTS.filter((e) => !e.botOnly)
const EVENT_IDS = new Set(EVENTS.map((e) => e.id))
const eventScopes = (ids) => EVENTS.filter((e) => ids.includes(e.id)).flatMap((e) => e.scopes)
const unique = (list) => [...new Set(list)]

export function emptyDesign() {
  return {
    name: '',
    color: COLORS[0],
    abilities: [...PRESETS[0].abilities],
    botEvents: [], // picked on top of the events the abilities bring
    userEvents: [],
  }
}

// Bot events the chosen abilities bring with them, by event id → ability.
export function abilityEvents(design) {
  const byEvent = {}
  ABILITIES.filter((a) => design.abilities.includes(a.id))
    .forEach((a) => a.events.forEach((e) => { byEvent[e] ??= a }))
  return byEvent
}

export function scopesFor(design) {
  const picked = ABILITIES.filter((a) => design.abilities.includes(a.id))
  const botEvents = design.botEvents || []
  const userEvents = design.userEvents || []
  return {
    scopes: unique([BASE_SCOPE.scope, ...picked.flatMap((a) => a.scopes), ...eventScopes(botEvents)]),
    events: unique([...picked.flatMap((a) => a.events), ...botEvents]),
    userScopes: unique(eventScopes(userEvents)),
    userEvents: [...userEvents],
    dmTab: picked.some((a) => a.dmTab),
  }
}

// Scopes and events the designer owns. Anything else in a manifest (slash
// commands, shortcuts, other scopes and events) belongs to whoever wrote it
// and is kept. An event scope is dropped only when its event was unpicked.
const ABILITY_SCOPES = new Set([BASE_SCOPE.scope, ...ABILITIES.flatMap((a) => a.scopes)])
const DESIGNER_EVENTS = new Set([...ABILITIES.flatMap((a) => a.events), ...EVENT_IDS])

function keepScopes(baseScopes, baseEvents, nowEvents, wanted, owned) {
  const unpicked = baseEvents.filter((e) => EVENT_IDS.has(e) && !nowEvents.includes(e))
  const dropped = new Set(eventScopes(unpicked))
  return (baseScopes || []).filter((s) => !owned.has(s) && !dropped.has(s) && !wanted.includes(s))
}

// Builds the manifest for a design. With a base (an existing bot's manifest)
// only the designer's own fields change and everything else is kept.
export function buildManifest(design, base = null) {
  const name = design.name.trim()
  const { scopes, events, userScopes, userEvents, dmTab } = scopesFor(design)
  const m = base ? JSON.parse(JSON.stringify(base)) : {}
  const baseSubs = m.settings?.event_subscriptions || {}

  // A description, if the bot has one, is kept as it is in Slack.
  m.display_information = { ...(m.display_information || {}), name, background_color: design.color }

  const features = { ...(m.features || {}) }
  features.app_home = {
    home_tab_enabled: false, messages_tab_read_only_enabled: false,
    ...(features.app_home || {}), messages_tab_enabled: dmTab,
  }
  features.bot_user = { always_online: true, ...(features.bot_user || {}), display_name: name }
  m.features = features

  const oauth = { ...(m.oauth_config || {}) }
  const keptBot = keepScopes(oauth.scopes?.bot, baseSubs.bot_events || [], events, scopes, ABILITY_SCOPES)
  const keptUser = keepScopes(oauth.scopes?.user, baseSubs.user_events || [], userEvents, userScopes, new Set())
  oauth.scopes = { ...(oauth.scopes || {}), bot: [...scopes, ...keptBot] }
  const allUser = [...userScopes, ...keptUser]
  if (allUser.length) oauth.scopes.user = allUser
  else delete oauth.scopes.user
  m.oauth_config = oauth

  // Socket Mode only for new bots: Slack reaches the bot over a connection it
  // opens, so nothing needs a public web address.
  const settings = base
    ? { ...(m.settings || {}) }
    : { org_deploy_enabled: false, socket_mode_enabled: true, token_rotation_enabled: false }
  const subs = { ...(settings.event_subscriptions || {}) }
  const allEvents = [...events, ...(subs.bot_events || []).filter((e) => !DESIGNER_EVENTS.has(e))]
  if (allEvents.length) subs.bot_events = allEvents
  else delete subs.bot_events
  const allUserEvents = [...userEvents, ...(subs.user_events || []).filter((e) => !EVENT_IDS.has(e))]
  if (allUserEvents.length) subs.user_events = allUserEvents
  else delete subs.user_events
  if (Object.keys(subs).length) settings.event_subscriptions = subs
  else delete settings.event_subscriptions
  m.settings = settings
  return m
}

// Reads a manifest back into the designer's choices (for editing a bot).
export function designFromManifest(manifest) {
  const scopes = new Set(manifest?.oauth_config?.scopes?.bot || [])
  const subs = manifest?.settings?.event_subscriptions || {}
  const design = {
    name: manifest?.display_information?.name || '',
    color: (manifest?.display_information?.background_color || COLORS[0]).toUpperCase(),
    abilities: ABILITIES.filter((a) => a.scopes.length && a.scopes.every((s) => scopes.has(s))).map((a) => a.id),
    userEvents: (subs.user_events || []).filter((e) => USER_EVENTS.some((u) => u.id === e)),
  }
  const brought = abilityEvents(design)
  design.botEvents = (subs.bot_events || []).filter((e) => EVENT_IDS.has(e) && !brought[e])
  return design
}

export function designProblems(design) {
  const problems = []
  const name = design.name.trim()
  if (!name) problems.push('Give the bot a name.')
  else if (name.length > 35) problems.push('Slack allows names up to 35 characters.')
  return problems
}

export const slackLinks = (appId) => ({
  settings: `https://api.slack.com/apps/${appId}`,
  install: `https://api.slack.com/apps/${appId}/install-on-team`,
  appToken: `https://api.slack.com/apps/${appId}/general`,
})

export const CONFIG_TOKEN_PAGE = 'https://api.slack.com/apps'

// --- calls ------------------------------------------------------------------

export class SlackProblem extends Error {
  constructor(kind, message, details = []) {
    super(message)
    this.kind = kind // 'vault' | 'token' | 'manifest' | 'slack' | 'network'
    this.details = details
  }
}

const TOKEN_ERRORS = new Set(['token_expired', 'token_revoked', 'invalid_auth', 'not_authed', 'account_inactive'])

const SLACK_WORDS = {
  ratelimited: 'Slack asked us to slow down. Try again in a minute.',
  app_not_found: 'Slack can\'t find that app, or your token can\'t manage it.',
  no_permission: 'Your token isn\'t allowed to manage that app.',
  missing_scope: 'This configuration token lacks the permission Slack needs.',
  too_many_apps: 'This workspace has reached Slack\'s app limit.',
}

// A running bot's two tokens, each its own vault key named after the bot.
export const botKeyName = (appId) => `slack-bot-${appId.toLowerCase()}`
export const appKeyName = (appId) => `slack-app-${appId.toLowerCase()}`

export function botKeyRequests(appId, name) {
  const bot = name || appId
  return [
    {
      key: botKeyName(appId),
      label: 'Bot token',
      reason: `Lets ${bot} read and answer Slack messages. Paste its Bot User OAuth Token (xoxb-…).`,
      sites: [{ host: 'slack.com', methods: ['POST'], paths: ['/api/*'] }],
    },
    {
      key: appKeyName(appId),
      label: 'App-level token',
      reason: `Opens ${bot}'s live Slack connection. Paste its app-level token (xapp-…) with connections:write.`,
      sites: [{ host: 'slack.com', methods: ['POST'], paths: ['/api/apps.connections.open'] }],
    },
  ]
}

// Asks the vault for one key as described; answers granted, pending, denied or paused.
export async function requestKey(token, request) {
  const res = await fetch('/api/keys/requests', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: request.key, reason: request.reason, sites: request.sites }),
  })
  if (!res.ok) throw new SlackProblem('network', 'Möbius couldn\'t reach your key vault.')
  return (await res.json()).status
}

// Checks a bot's tokens with Slack: the bot token must name the bot, and the
// app-level token must be able to open a live connection (none is kept open).
export async function checkBotTokens(token, appId) {
  const who = await slackCall(token, botKeyName(appId), 'auth.test', {})
  await slackCall(token, appKeyName(appId), 'apps.connections.open', {})
  return { botUser: who.user || '', team: who.team || '' }
}

export async function askForKey(token, key) {
  const res = await fetch('/api/keys/requests', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(keyRequest(key)),
  })
  if (!res.ok) throw new SlackProblem('network', 'Möbius couldn\'t reach your key vault.')
  return res.json()
}

// One Slack Web API call, sent through the vault with one workspace's token.
// Every problem is a SlackProblem that names the workspace key it came from.
export async function slackCall(token, key, method, params) {
  let res
  const problem = (kind, message, details) => Object.assign(new SlackProblem(kind, message, details), { key })
  try {
    res = await fetch(`/api/keys/use/${key}/slack.com/api/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    })
  } catch {
    throw problem('network', 'Couldn\'t reach Slack. Check the connection and try again.')
  }
  if (res.headers.get('X-Vault-Denied')) {
    throw problem('vault', 'This app isn\'t allowed to use that workspace\'s configuration token yet.')
  }
  let body = null
  try { body = await res.json() } catch { /* handled below */ }
  if (!body) throw problem('network', `Slack answered unexpectedly (HTTP ${res.status}).`)
  if (body.ok) return body
  const code = body.error || 'unknown_error'
  if (TOKEN_ERRORS.has(code)) {
    throw problem('token', code === 'token_expired'
      ? 'This workspace\'s Slack configuration token has expired. They last 12 hours.'
      : 'Slack didn\'t accept this workspace\'s configuration token.')
  }
  if (code === 'invalid_manifest') {
    const details = (body.errors || []).map((e) => `${e.message}${e.pointer ? ` (${e.pointer})` : ''}`)
    throw problem('manifest', 'Slack found a problem with this bot\'s settings.', details)
  }
  throw problem('slack', SLACK_WORDS[code] || `Slack said: ${code}.`)
}

const manifestCall = (token, key, method, params) => slackCall(token, key, `apps.manifest.${method}`, params)

export const validateManifest = (token, key, manifest) =>
  manifestCall(token, key, 'validate', { manifest: JSON.stringify(manifest) })
export const createApp = (token, key, manifest) =>
  manifestCall(token, key, 'create', { manifest: JSON.stringify(manifest) })
export const updateApp = (token, key, appId, manifest) =>
  manifestCall(token, key, 'update', { app_id: appId, manifest: JSON.stringify(manifest) })
export const exportApp = (token, key, appId) => manifestCall(token, key, 'export', { app_id: appId })
export const deleteApp = (token, key, appId) => manifestCall(token, key, 'delete', { app_id: appId })

// The Möbius owner's own Slack person: whoever made the workspace's
// configuration token. Their name comes from the bot when it may read names.
// Answers { id, name, handle } or null when Slack won't say.
export async function workspaceOwner(token, workspaceKey, appId) {
  let who
  try { who = await slackCall(token, workspaceKey, 'auth.test', {}) } catch { return null }
  if (!who.user_id) return null
  let name = ''
  try {
    const u = (await slackCall(token, botKeyName(appId), 'users.info', { user: who.user_id })).user || {}
    name = u.real_name || u.profile?.real_name || u.profile?.display_name || ''
  } catch { /* no users:read or no bot token yet: the handle will do */ }
  return { id: who.user_id, name: name || who.user || who.user_id, handle: who.user || '' }
}

// Which workspace a token belongs to: { name, teamId, url }. Slack may not
// answer this for a configuration token; callers then keep the owner's name.
export async function whichWorkspace(token, key) {
  const body = await slackCall(token, key, 'auth.test', {})
  return { name: body.team || '', teamId: body.team_id || '', url: body.url || '' }
}
