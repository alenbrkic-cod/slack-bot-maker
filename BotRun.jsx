import React, { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircleFilled, ChevronDown, ExternalLink, Play, Reload, Warning } from '@openai/apps-sdk-ui/components/Icon'
import { FIRST_KEY, SlackProblem, workspaceOwner, runnerGaps, appKeyName, botKeyName, botKeyRequests, requestKey, slackCall, slackLinks } from './slack.js'

// A bot's setup as numbered steps, each marked done only from a real check:
//   1 bot token       Slack answers auth.test with it
//   2 app-level token Slack opens a live connection with it
//   3 running         the runner job reports it connected
// There is no step for access: the owner is put on the allowed list by this
// window, and everyone else is handled under Who can use it.
// A done step folds to its title row (tap to open it again). Once all three
// are done the list is not shown at all; it comes back by itself if a check
// fails later. A line then says whether it has answered in Slack yet (the
// runner's answer count), which confirms the whole loop. Who may use the bot
// is its own section below the steps, and the one place to Allow or Block.
// Files, each with one writer:
//   access-<APP>.json    this window   {allowed: [...], blocked: [...], ownerAdded}
//   requests-<APP>.json  the runner    people who asked to use the bot
//   status-<APP>.json    the runner    connection state, version, activity

const STALE_SECONDS = 180
const REFRESH_MS = 6000

export const RUN_CSS = `
  .bm-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .bm-steps2 { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column;
    border: 1px solid var(--border); border-radius: 14px; background: var(--bg); overflow: hidden; }
  .bm-step { display: flex; gap: 14px; padding: 14px 16px; border-top: 1px solid var(--border); }
  .bm-step:first-child { border-top: 0; }
  .bm-step.later { opacity: .55; }
  .bm-num { width: 28px; height: 28px; border-radius: 50%; flex: none; display: grid; place-items: center;
    font-size: 13px; font-weight: 700; background: var(--surface-2); color: var(--muted); margin-top: 1px; }
  .bm-step.now .bm-num { background: var(--accent-fill); color: var(--accent-fg); }
  .bm-step.done .bm-num { background: none; color: var(--green); }
  .bm-step.warn .bm-num { background: color-mix(in srgb, var(--warning) 20%, transparent); color: var(--warning-text); }
  .bm-step-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .bm-step-title { font-size: 14.5px; font-weight: 650; line-height: 1.35; }
  .bm-step-how { font-size: 13px; color: var(--muted); line-height: 1.5; margin: 0; }
  .bm-step-state { font-size: 13px; line-height: 1.45; margin: 0; color: var(--muted); }
  .bm-step-state.ok { color: var(--green-text); }
  .bm-step-state.warn { color: var(--warning-text); }
  .bm-working { margin: 10px 2px 0; font-size: 13.5px; line-height: 1.45; color: var(--muted); }
  .bm-working.ok { color: var(--green-text); }
  .bm-step-head { display: flex; align-items: center; gap: 8px; min-height: 28px; }
  .bm-step-head .bm-step-title { flex: 1; min-width: 0; }
  .bm-fold { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; margin: -8px 0; padding: 8px 0;
    min-height: 44px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 8px; }
  .bm-fold:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-fold .bm-step-title { flex: 1; min-width: 0; }
  .bm-chev { flex: none; color: var(--muted); transition: transform .15s ease; }
  .bm-fold[aria-expanded="true"] .bm-chev { transform: rotate(180deg); }
  .bm-step.folded { padding-top: 10px; padding-bottom: 10px; align-items: center; }
  .bm-step.folded .bm-num { margin-top: 0; }
  @media (prefers-reduced-motion: reduce) { .bm-chev { transition: none; } }
  .bm-step-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .bm-btn.small { min-height: 36px; padding: 0 12px; font-size: 13.5px; }
  .bm-link { color: var(--accent-text); font-size: 13.5px; font-weight: 600; text-decoration: none; display: inline-flex;
    align-items: center; gap: 4px; min-height: 36px; padding: 0 4px; border-radius: 8px; }
  .bm-link:focus-visible { outline: 2px solid var(--accent); }
  .bm-people { border: 1px solid var(--border); border-radius: 14px; background: var(--bg); overflow: hidden; }
  .bm-person { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 14px; min-height: 56px;
    padding: 8px 12px 8px 16px; border-top: 1px solid var(--border); }
  .bm-person:first-child { border-top: 0; }
  .bm-person.asking { background: color-mix(in srgb, var(--accent) 7%, var(--bg)); }
  .bm-person > span { flex: 1; min-width: 150px; }
  .bm-person-tag { font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 99px; background: var(--surface-2); color: var(--muted); }
  .bm-person-tag.ok { color: var(--green-text); background: color-mix(in srgb, var(--green) 14%, transparent); }
  .bm-person-tag.ask { color: var(--accent-text); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .bm-access-head { display: flex; align-items: baseline; gap: 8px; margin: 20px 0 10px; }
  .bm-access-head h3 { font-size: 13px; font-weight: 650; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin: 0; }
  .bm-access-empty { font-size: 13.5px; color: var(--muted); line-height: 1.5; margin: 0; padding: 14px 16px; }
  .bm-person small { display: block; font-size: 12.5px; color: var(--muted); }
`

function when(seconds) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(seconds * 1000))
}

// The runner writes these outside this window, so they are re-read now and
// then while the app is visible.
function useRuntime(appId) {
  const store = window.mobius?.storage
  const [status, setStatus] = useState(null)
  const [requests, setRequests] = useState([])
  const [access, setAccess] = useState({ allowed: [], blocked: [] })
  const [accessOk, setAccessOk] = useState(true)
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    const [s, r, a] = await Promise.allSettled([
      store.get(`status-${appId}.json`), store.get(`requests-${appId}.json`), store.get(`access-${appId}.json`),
    ])
    if (s.status === 'fulfilled') setStatus(s.value)
    if (r.status === 'fulfilled') setRequests(Array.isArray(r.value?.requests) ? r.value.requests : [])
    if (a.status === 'fulfilled') {
      setAccess({ ...(a.value || {}), allowed: a.value?.allowed || [], blocked: a.value?.blocked || [] })
      setAccessOk(true)
    } else setAccessOk(false)
    setLoaded(true)
  }, [store, appId])

  useEffect(() => {
    load()
    const timer = setInterval(() => { if (window.mobius?.visible !== false) load() }, REFRESH_MS)
    const off = window.mobius?.onVisibilityChange?.((v) => { if (v) load() })
    return () => { clearInterval(timer); if (typeof off === 'function') off() }
  }, [load])

  // Only this window writes the access file; the runner reads it per message.
  // extra: fields saved alongside, such as the owner-added mark.
  const decide = useCallback(async (person, verdict, extra = {}) => {
    const entry = { id: person.id, name: person.name || person.id, handle: person.handle || '' }
    const next = {
      ...access,
      ...extra,
      allowed: access.allowed.filter((p) => p.id !== person.id),
      blocked: access.blocked.filter((p) => p.id !== person.id),
    }
    if (verdict === 'allow') next.allowed.push(entry)
    if (verdict === 'block') next.blocked.push(entry)
    const before = access
    setAccess(next)
    try { await store.set(`access-${appId}.json`, next) } catch {
      setAccess(before)
      throw new Error('Couldn’t save that decision. Try again.')
    }
  }, [store, appId, access])

  // The runner drops a request only on its next round; a person this window
  // already decided is no longer asking, so they show once, in the list below.
  const decided = new Set([...access.allowed, ...access.blocked].map((p) => p.id))
  const open = requests.filter((r) => !decided.has(r.id))

  // Marks saved without changing anyone's access.
  const mark = useCallback(async (extra) => {
    const next = { ...access, ...extra }
    setAccess(next)
    try { await store.set(`access-${appId}.json`, next) } catch { /* tried again next time */ }
  }, [store, appId, access])

  return { status, requests: open, access, accessOk, decide, mark, loaded }
}

// Checks one token with Slack. Answers { state: 'ok' | 'missing' | 'asking' |
// 'refused' | 'error', detail }. A borrow the vault refuses asks nobody.
export async function checkToken(token, appId, which) {
  try {
    if (which === 'bot') {
      const who = await slackCall(token, botKeyName(appId), 'auth.test', {})
      return { state: 'ok', detail: `Slack knows it as @${who.user} in ${who.team}.`, botUser: who.user_id }
    }
    await slackCall(token, appKeyName(appId), 'apps.connections.open', {})
    return { state: 'ok', detail: 'Slack opened a live connection with it.' }
  } catch (err) {
    if (err instanceof SlackProblem && err.kind === 'vault') return { state: 'missing' }
    if (err instanceof SlackProblem && err.kind === 'token') return { state: 'refused', detail: 'Slack didn’t accept this token.' }
    return { state: 'error', detail: err?.message || String(err) }
  }
}

// foldable: done and nothing in it needs you, so it shows only its title row.
export function Step({ n, title, done, now, warn, foldable, children }) {
  const [open, setOpen] = useState(false)
  const folded = foldable && !open
  const cls = done ? 'done' : warn ? 'warn' : now ? 'now' : 'later'
  const label = <div className="bm-step-title">{title}<span className="bm-visually-hidden">{done ? ' — done' : ''}</span></div>
  return (
    <li className={`bm-step ${cls}${folded ? ' folded' : ''}`} aria-current={now && !done ? 'step' : undefined}>
      <span className="bm-num" aria-hidden="true">{done ? <CheckCircleFilled width={24} height={24} /> : n}</span>
      <div className="bm-step-body">
        {foldable ? (
          <div className="bm-step-head">
            <button type="button" className="bm-fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {label}<ChevronDown className="bm-chev" width={18} height={18} aria-hidden="true" />
            </button>
          </div>
        ) : label}
        {!folded && children}
      </div>
    </li>
  )
}

export function BotRun({ token, bot, busy, onRunChange, onAddRunnerScopes, onTokensChecked, onReinstalled }) {
  const { appId } = bot
  const name = bot.manifest?.display_information?.name || appId
  const links = slackLinks(appId)
  const { status, requests, access, accessOk, decide, mark, loaded } = useRuntime(appId)
  const [botTok, setBotTok] = useState({ state: 'checking' })
  const [appTok, setAppTok] = useState({ state: 'checking' })
  const [note, setNote] = useState('')
  const reported = useRef(false)

  const verify = useCallback(async () => {
    const [b, a] = await Promise.all([checkToken(token, appId, 'bot'), checkToken(token, appId, 'app')])
    setBotTok((prev) => (prev.state === 'asking' && b.state === 'missing' ? prev : b))
    setAppTok((prev) => (prev.state === 'asking' && a.state === 'missing' ? prev : a))
    return [b, a]
  }, [token, appId])

  useEffect(() => { verify() }, [verify])

  // Access needs no step: the owner (whoever made this workspace's
  // configuration token) is allowed by themselves, once per bot. A later
  // Block from this window stands; ownerAdded stops it from being redone.
  const selfTried = useRef(false)
  useEffect(() => {
    if (!loaded || !accessOk || access.ownerAdded || selfTried.current) return
    if (botTok.state === 'checking' || botTok.state === 'asking') return  // its name needs the bot token
    selfTried.current = true
    workspaceOwner(token, bot.workspaceKey || FIRST_KEY, appId).then((me) => {
      if (!me) return
      const known = [...access.allowed, ...access.blocked].some((p) => p.id === me.id)
      return known ? mark({ ownerAdded: true }) : decide(me, 'allow', { ownerAdded: true })
    }).catch(() => {})
  }, [loaded, accessOk, access, botTok.state, token, bot.workspaceKey, appId, decide, mark])

  // Both tokens working proves Slack's two setup steps; record it once.
  useEffect(() => {
    if (botTok.state === 'ok' && appTok.state === 'ok' && !reported.current) {
      reported.current = true
      if (!bot.tokensChecked) onTokensChecked(appId)
    }
  }, [botTok.state, appTok.state, bot.tokensChecked, onTokensChecked, appId])

  // While Möbius is asking for a token, look again every few seconds.
  const asking = botTok.state === 'asking' || appTok.state === 'asking'
  useEffect(() => {
    if (!asking) return undefined
    const timer = setInterval(() => { if (window.mobius?.visible !== false) verify() }, 4000)
    return () => clearInterval(timer)
  }, [asking, verify])

  async function addToken(which) {
    setNote('')
    const request = botKeyRequests(appId, name)[which === 'bot' ? 0 : 1]
    const set = which === 'bot' ? setBotTok : setAppTok
    try {
      const answer = await requestKey(token, request)
      if (answer === 'denied') { set({ state: 'error', detail: 'You said no to this earlier. In Settings › Keys, under “You said no”, press “Let it ask again”, then press this button again.' }); return }
      if (answer === 'paused') { set({ state: 'error', detail: 'Slack Bot Maker is switched off for this token in Settings › Keys.' }); return }
      if (answer !== 'granted') { set({ state: 'asking' }); return }
      set(await checkToken(token, appId, which))
    } catch (err) { set({ state: 'error', detail: err?.message || String(err) }) }
  }

  const fresh = status?.updated_at && Date.now() / 1000 - status.updated_at < STALE_SECONDS
  const connected = bot.run && fresh && status?.state === 'connected'
  const answered = (status?.answered || 0) > 0
  const tokensOk = botTok.state === 'ok' && appTok.state === 'ok'
  const s1 = botTok.state === 'ok' && !bot.needsReinstall
  const s2 = appTok.state === 'ok'
  const s3 = tokensOk && connected
  const gaps = runnerGaps(bot.manifest)
  const current = !s1 ? 1 : !s2 ? 2 : !s3 ? 3 : 0
  const ready = s1 && s2 && s3
  // Nothing is shown as missing until the first checks are back, so a set-up
  // bot never flashes its steps on opening.
  const settled = loaded && botTok.state !== 'checking' && appTok.state !== 'checking'
  const allDone = ready && !gaps.length
  const reached = (status?.activity || []).some((a) => a.outcome === 'sent')
  const decideOrSay = (person, verdict) => decide(person, verdict).catch((err) => setNote(err.message))

  // One press per token: it opens the Slack page that shows the token and
  // asks the vault for it at the same moment, so the paste box is already
  // waiting over this window when the owner comes back with it copied.
  function openSlackFor(which) {
    const tok = which === 'bot' ? botTok : appTok
    if (tok.state !== 'ok' && tok.state !== 'asking') addToken(which)
  }

  function tokenState(tok, label) {
    if (tok.state === 'checking') return <p className="bm-step-state">Checking with Slack…</p>
    if (tok.state === 'ok') return <p className="bm-step-state ok">{tok.detail}</p>
    if (tok.state === 'asking') return <p className="bm-step-state warn">Waiting for the {label}: paste it in the box over this window. This updates by itself.</p>
    if (tok.state === 'missing') return null
    return <p className="bm-step-state warn"><Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />{tok.detail}</p>
  }

  const runState = !bot.run ? null
    : !fresh ? 'Starting — the runner picks it up within a minute…'
      : status.state === 'connected' ? `Connected to Slack${status.version ? ` · runner ${status.version}` : ''}.`
        : status.state === 'needs_keys' ? 'The runner can’t use its tokens yet.'
          : status.state === 'error' ? `Slack refused the connection${status.detail ? `: ${status.detail}` : '.'}`
            : `${status.state[0].toUpperCase()}${status.state.slice(1)}…`

  return (
    <div className="bm-run" role="group" aria-label={`Set up and run ${name}`}>
      {!settled && <p className="bm-step-state">Checking with Slack…</p>}
      {settled && !allDone && (
      <ol className="bm-steps2">
        <Step n={1} title="Install it in Slack" done={s1} now={current === 1}
          warn={bot.needsReinstall} foldable={s1}>
          {bot.needsReinstall
            ? <p className="bm-step-state warn">Its permissions changed, so Slack needs you to install it again.</p>
            : !s1 && <p className="bm-step-how">Press <b>Install in Slack</b> and allow it. Copy the <b>Bot User OAuth Token</b> (xoxb-…) Slack shows next, then paste it in the box waiting here.</p>}
          {tokenState(botTok, 'bot token')}
          {(!s1 || bot.needsReinstall) && (
            <div className="bm-step-actions">
              <a className={`bm-btn small${bot.needsReinstall ? ' outline' : ''}`} href={links.install} target="_blank" rel="noreferrer"
                onClick={() => openSlackFor('bot')}>Install in Slack<ExternalLink width={14} height={14} /></a>
              {bot.needsReinstall && <button type="button" className="bm-btn small" onClick={() => onReinstalled(appId)}>I reinstalled it</button>}
            </div>
          )}
        </Step>

        <Step n={2} title="Get its app-level token" done={s2} now={current === 2} foldable={s2}>
          {!s2 && <p className="bm-step-how">Press <b>Get token in Slack</b>. Under <b>App-Level Tokens</b> press <b>Generate Token and Scopes</b>, add <b>connections:write</b> and generate. Copy the xapp-… token and paste it in the box waiting here.</p>}
          {tokenState(appTok, 'app-level token')}
          {!s2 && (
            <div className="bm-step-actions">
              <a className={`bm-btn small${current === 2 ? '' : ' outline'}`} href={links.appToken} target="_blank" rel="noreferrer"
                onClick={() => openSlackFor('app')}>Get token in Slack<ExternalLink width={14} height={14} /></a>
            </div>
          )}
        </Step>

        <Step n={3} title="Run it on this Möbius" done={s3} now={current === 3} warn={gaps.length > 0} foldable={s3 && !gaps.length}>
          {gaps.length > 0 && (
            <>
              <p className="bm-step-state warn"><Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                Möbius needs a few more permissions to run it well: {gaps.map((g) => g.title.toLowerCase()).join(', ')}. Without them, people asking to use it show only as a Slack ID.</p>
              <div className="bm-step-actions">
                <button type="button" className="bm-btn small" onClick={() => onAddRunnerScopes(bot)} disabled={busy}>
                  {busy ? 'Saving…' : 'Add missing permissions'}</button>
              </div>
            </>
          )}
          {!bot.run && <p className="bm-step-how">Your Möbius agent answers as {name}. Run each bot in one place only: two places holding its tokens split its messages.</p>}
          {runState && <p className={`bm-step-state${s3 ? ' ok' : status?.state === 'error' || status?.state === 'needs_keys' ? ' warn' : ''}`}>{runState}</p>}
          {!bot.run && (
            <div className="bm-step-actions">
              <button type="button" className="bm-btn small" onClick={() => onRunChange(appId, true)} disabled={!tokensOk}
                title={tokensOk ? '' : 'Finish steps 1 and 2 first'}><Play width={16} height={16} />Run</button>
            </div>
          )}
        </Step>
      </ol>
      )}
      {settled && ready && (
        <p className={`bm-working${answered ? ' ok' : ''}`} role="status">
          {answered
            ? `Working: it has answered in Slack ${status.answered} time${status.answered === 1 ? '' : 's'}.`
            : reached
              ? 'Your message reached Möbius. The answer posts when the agent finishes.'
              : 'Ready. @mention it in Slack and your Möbius agent answers in the thread. Each thread is also a chat here in Möbius.'}
        </p>
      )}
      <Access requests={requests} access={access} accessOk={accessOk} note={note} onDecide={decideOrSay} />
    </div>
  )
}

// Who may use the bot: people waiting for an answer first, then everyone
// already allowed or blocked, each with the one button that changes it.
function Access({ requests, access, accessOk, note, onDecide }) {
  const people = [...access.allowed.map((p) => [p, 'allowed']), ...access.blocked.map((p) => [p, 'blocked'])]
  return (
    <section aria-labelledby="bm-access">
      <div className="bm-access-head"><h3 id="bm-access">Who can use it</h3></div>
      {!accessOk && <p className="bm-step-state warn" style={{ marginBottom: 8 }}>Couldn’t read who may use it, so it answers nobody until this loads.</p>}
      <div className="bm-people">
        {requests.map((r) => (
          <div className="bm-person asking" key={r.id}>
            <span>{r.name || r.id}<small>Asked in {r.where}{r.last_at ? ` · ${when(r.last_at)}` : ''}</small></span>
            <span className="bm-person-tag ask" style={{ flex: 'none', minWidth: 0 }}>Asking</span>
            <button type="button" className="bm-btn small" onClick={() => onDecide(r, 'allow')} disabled={!accessOk}>Allow</button>
            <button type="button" className="bm-btn small outline" onClick={() => onDecide(r, 'block')} disabled={!accessOk}>Block</button>
          </div>
        ))}
        {people.map(([p, kind]) => (
          <div className="bm-person" key={p.id}>
            <span>{p.name || p.id}{p.handle && p.handle !== p.name ? <small>@{p.handle}</small> : null}</span>
            <span className={`bm-person-tag${kind === 'allowed' ? ' ok' : ''}`} style={{ flex: 'none', minWidth: 0 }}>{kind === 'allowed' ? 'Allowed' : 'Blocked'}</span>
            <button type="button" className="bm-btn small outline" onClick={() => onDecide(p, kind === 'allowed' ? 'block' : 'allow')}
              disabled={!accessOk}>{kind === 'allowed' ? 'Block' : 'Allow'}</button>
          </div>
        ))}
        {!requests.length && !people.length && (
          <p className="bm-access-empty">Nobody yet. Anyone who @mentions it or messages it in Slack shows up here for you to allow or block.</p>
        )}
      </div>
      {note && <p className="bm-step-state warn" role="alert" style={{ marginTop: 8 }}>{note}</p>}
    </section>
  )
}
