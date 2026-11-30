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
  if (!name) problems.push('Give it a name.')
  else if (name.length > 35) problems.push('Slack allows names up to 35 characters.')
  return problems
}

// --- scheduled posters ------------------------------------------------------
// A poster is a Slack app that only posts: no events, no Socket Mode, so it
// needs just its bot token. chat:write.public lets it post in public channels
// without being invited; the read scopes fill the channel and people picker;
// im:write opens the direct message it posts to a person in.
export const POSTER_SCOPES = ['chat:write', 'chat:write.public', 'channels:read', 'groups:read', 'users:read', 'im:write']

export const WEEKDAYS = [1, 2, 3, 4, 5]
// The shortest and longest repeat; under 5 minutes would flood a channel.
export const INTERVAL_LIMITS = { minutes: [5, 720], hours: [1, 24] }
export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7]

// Switching the unit keeps the same length of time (1 hour -> 60 minutes),
// held inside the new unit's limits, so a valid repeat never turns invalid.
export function convertInterval(every, from, to) {
  if (from === to) return { unit: to, every }
  const minutes = Number(every) * (from === 'hours' ? 60 : 1)
  const [lo, hi] = INTERVAL_LIMITS[to]
  const value = to === 'hours' ? Math.round(minutes / 60) : minutes
  return { unit: to, every: Number.isFinite(value) && value > 0 ? Math.min(hi, Math.max(lo, value)) : lo }
}

export function emptyPoster() {
  return {
    enabled: true,
    mode: 'agent', // 'agent': Möbius writes it each time (the default) | 'text': the message as written
    text: '',
    prompt: '',
    repeat: 'days', // 'days': once at `time` on each chosen day | 'interval': every `every` `unit`
    days: [...WEEKDAYS], // ISO weekdays, 1 = Monday
    time: '09:00',
    every: 1,
    unit: 'hours', // 'minutes' | 'hours'
    window: { on: false, from: '09:00', to: '17:00' }, // an interval posts only between these, when on
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    targets: [], // [{ id, name, type: 'channel' | 'person', private? }]
  }
}

export function posterManifest(design, base = null) {
  const name = design.name.trim()
  const m = base ? JSON.parse(JSON.stringify(base)) : {}
  m.display_information = { ...(m.display_information || {}), name, background_color: design.color }
  const features = { ...(m.features || {}) }
  // Its Messages tab is where the posts it sends to a person appear; nobody
  // can write back, because nothing would hear it.
  features.app_home = {
    home_tab_enabled: false, ...(features.app_home || {}),
    messages_tab_enabled: true, messages_tab_read_only_enabled: true,
  }
  features.bot_user = { always_online: false, ...(features.bot_user || {}), display_name: name }
  m.features = features
  const oauth = { ...(m.oauth_config || {}) }
  oauth.scopes = { ...(oauth.scopes || {}), bot: unique([...POSTER_SCOPES, ...(oauth.scopes?.bot || [])]) }
  m.oauth_config = oauth
  m.settings = base
    ? { ...(m.settings || {}) }
    : { org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false }
  return m
}

export function posterProblems(design) {
  const problems = designProblems(design)
  const p = design.poster || {}
  if (p.mode === 'agent' ? !p.prompt?.trim() : !p.text?.trim()) {
    problems.push(p.mode === 'agent' ? 'Tell Möbius what to write.' : 'Write the message it posts.')
  }
  if (!p.days?.length) problems.push('Pick at least one day.')
  const hhmm = (t) => /^\d{2}:\d{2}$/.test(t || '')
  if (p.repeat === 'interval') {
    const [lo, hi] = INTERVAL_LIMITS[p.unit] || INTERVAL_LIMITS.hours
    const unit = p.unit === 'minutes' ? 'minutes' : 'hours'
    if (!Number.isInteger(p.every)) problems.push(`Say how often it repeats: ${lo} to ${hi} ${unit}.`)
    else if (p.every < lo) problems.push(`Repeat every: the shortest is ${lo} ${unit}, so it can’t flood a channel.`)
    else if (p.every > hi) problems.push(`Repeat every: the longest is ${hi} ${unit}${unit === 'minutes' ? ', or switch to hours' : ''}.`)
    if (p.window?.on && !(hhmm(p.window.from) && hhmm(p.window.to) && p.window.to > p.window.from)) problems.push('Pick hours where the end comes after the start.')
  } else if (!hhmm(p.time)) problems.push('Pick a time.')
  return problems
}

export const posterKeyRequest = (appId, name) => ({
  key: botKeyName(appId),
  reason: `Lets ${name || appId} post your scheduled messages in Slack and list the channels and people you can send them to. Paste its Bot User OAuth Token (xoxb-…).`,
  sites: [{ host: 'slack.com', methods: ['POST'], paths: ['/api/*'] }],
})

async function pages(token, appId, method, params, field) {
  const out = []
  let cursor = ''
  do {
    const body = await slackCall(token, botKeyName(appId), method, { ...params, limit: '1000', ...(cursor ? { cursor } : {}) })
    out.push(...(body[field] || []))
    cursor = body.response_metadata?.next_cursor || ''
  } while (cursor && out.length < 10000)
  return out
}

// What the poster may post to: public channels, private channels it was
// invited to, and the people in the workspace (no bots, no deactivated).
export async function listDestinations(token, appId) {
  const [channels, users] = await Promise.all([
    pages(token, appId, 'conversations.list', { types: 'public_channel,private_channel', exclude_archived: 'true' }, 'channels'),
    pages(token, appId, 'users.list', {}, 'members'),
  ])
  return {
    channels: channels
      .map((c) => ({ id: c.id, name: c.name, type: 'channel', private: !!c.is_private }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    people: users
      .filter((u) => !u.deleted && !u.is_bot && u.id !== 'USLACKBOT')
      .map((u) => ({
        id: u.id, type: 'person',
        name: u.real_name || u.profile?.real_name || u.profile?.display_name || u.name,
        handle: u.profile?.display_name || u.name || '',
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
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

// --- testing a poster's Möbius instructions ---------------------------------
// The same rules the runner gives Möbius for a real post (runner_core.py
// poster_system_prompt / poster_request): keep the two in step.
export const POSTER_SKIP = 'SKIP:'
const posterSystemPrompt = (name) =>
  `You write the message that the Slack app "${name}" posts automatically on a schedule ` +
  'for the Möbius owner. Do any research the instructions need, then end your turn with only ' +
  'the message itself, in Markdown: no preamble, no notes to the owner, no sign-off unless asked. ' +
  'Your final text is posted to Slack exactly as written, and nobody in Slack can reply to you. ' +
  `If the message can't or shouldn't be written this time, answer with "${POSTER_SKIP}" ` +
  'followed by the reason, and nothing is posted.'

const TEST_SECONDS = 10 * 60
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Reads one of this app's own chats through a short-lived pass for it.
async function readOwnChat(token, chatId, instance) {
  const json = async (res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() }
  const grant = await json(await fetch(`/api/app-chats/${chatId}/embed-capability`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ instance_id: instance }),
  }))
  const session = await json(await fetch('/api/app-chat-embeds/session', {
    method: 'POST', headers: { Authorization: `Bearer ${grant.capability}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ instance_id: instance }),
  }))
  return json(await fetch(`/api/chats/${chatId}?limit=6`, {
    headers: { Authorization: `Bearer ${session.token}`, 'X-Mobius-Embed-Instance': instance },
  }))
}

// The answer after the agent's last tool step, as the runner reads it.
function finishedText(chat, sinceMs) {
  const m = [...(chat.messages || [])].reverse().find((x) => x.role === 'assistant')
  if (!m || Number(m.ts || 0) < sinceMs) return null
  const blocks = m.blocks || []
  const asks = blocks.some((b) => b.type === 'question')
  let lastTool = -1
  blocks.forEach((b, i) => { if (b.type === 'tool') lastTool = i })
  const text = blocks.slice(lastTool + 1).filter((b) => b.type === 'text')
    .map((b) => (b.content || '').trim()).filter(Boolean).join('\n\n') || (m.content || '').trim()
  return { text, asks }
}

// Asks Möbius to write one post from these instructions, exactly as a
// scheduled run would, and answers { text } or { skipped }. Nothing goes to
// Slack. `onChat` gets the chat id as soon as Möbius starts, so the screen
// can link to it; `signal` cancels the wait.
export async function testPosterPrompt({ token, name, prompt, tz, onChat, signal }) {
  const appName = name.trim() || 'this poster'
  let when
  try {
    when = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date())
  } catch { when = new Date().toUTCString() }
  const since = Date.now() - 1000
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const { chatId } = await window.mobius.chat.start({
    scope: `poster-test:${id}`,
    scopeLabel: `${appName} · test post`,
    title: `${appName}: test post`.slice(0, 80),
    systemPrompt: posterSystemPrompt(appName),
    draft: `Write the post for ${when}. It goes to Slack.\n\nThe owner's instructions:\n\n${prompt.trim()}`,
  })
  onChat?.(chatId)
  const instance = `slack-bot-maker-test-${chatId}`
  const began = Date.now()
  while (Date.now() - began < TEST_SECONDS * 1000) {
    await sleep(3000)
    if (signal?.aborted) throw new Error('Stopped.')
    let chat
    try { chat = await readOwnChat(token, chatId, instance) } catch { continue }
    if (chat.running || chat.pending_messages?.length) continue
    const reply = finishedText(chat, since)
    if (!reply) continue
    if (reply.asks || chat.pending_question_id) throw new Error('Möbius asked you a question instead of writing the post. Open the chat to answer it, or make the instructions clearer.')
    if (!reply.text) throw new Error('Möbius finished without writing the post.')
    if (reply.text.toUpperCase().startsWith(POSTER_SKIP)) return { skipped: reply.text.slice(POSTER_SKIP.length).trim() || 'no reason given' }
    return { text: reply.text }
  }
  throw new Error('Möbius is still writing after 10 minutes. Open the chat to see how it’s going.')
}
