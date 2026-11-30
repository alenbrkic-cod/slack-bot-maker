import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, ExternalLink, Lock, Pause, Play, Reload, Search, Sparkles, Users, Warning, X } from '@openai/apps-sdk-ui/components/Icon'
import { EVERY_DAY, SlackProblem, WEEKDAYS, convertInterval, listDestinations, testPosterPrompt, posterKeyRequest, requestKey, slackLinks } from './slack.js'
import { Step, checkToken } from './BotRun.jsx'

// A scheduled poster: a Slack app that posts one message, on the days and at
// the time the owner picks, to the channels and people the owner picks. The
// message is either written here or written by the Möbius agent each time.
// Files, each with one writer:
//   bots.json            this window   the poster's settings, under `poster`
//   poster-<APP>.json    the runner    what it posted last, and when

const REFRESH_MS = 6000
const SHOWN = 40 // rows per group before searching narrows them

export const POSTER_CSS = `
  .bm-textarea { min-height: 120px; resize: vertical; line-height: 1.5; }
  .bm-seg { display: flex; gap: 2px; padding: 3px; border-radius: 12px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--border); align-self: flex-start; max-width: 100%; flex-wrap: wrap; }
  .bm-seg button { min-height: 40px; padding: 0 14px; border: 0; border-radius: 9px; background: transparent; color: var(--muted);
    font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 7px; }
  .bm-seg button[aria-checked="true"] { background: var(--bg); color: var(--text); box-shadow: 0 1px 3px rgba(0, 0, 0, .18); }
  .bm-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-days { display: flex; gap: 6px; flex-wrap: wrap; }
  .bm-day { min-width: 52px; min-height: 44px; padding: 0 10px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg);
    color: var(--text); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .bm-day[aria-pressed="true"] { background: var(--accent-fill); border-color: var(--accent-fill); color: var(--accent-fg); }
  .bm-day:focus-visible, .bm-quick:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-quicks { display: flex; gap: 4px; margin-top: 4px; }
  .bm-quick { min-height: 36px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: var(--accent-text);
    font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
  .bm-quick:hover { background: var(--surface-2); }
  .bm-time-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .bm-time { width: 150px; }
  .bm-input.bm-num { width: 96px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font-size: 16px; text-align: left; padding: 10px 12px; }
  .bm-unit { width: auto; min-width: 120px; }
  .bm-quick[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .bm-check { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 14px; cursor: pointer; align-self: flex-start; }
  .bm-check input { width: 20px; height: 20px; margin: 0; accent-color: var(--accent); }
  .bm-check:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 8px; }
  .bm-sched { margin: -6px 0 16px; font-weight: 600; color: var(--text); }
  .bm-picker { border: 1px solid var(--border); border-radius: 14px; background: var(--bg); overflow: hidden; }
  .bm-picked { display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 12px; border-bottom: 1px solid var(--border); }
  .bm-pick-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 4px 0 10px; border-radius: 99px;
    background: color-mix(in srgb, var(--accent) 12%, var(--bg)); color: var(--text); font-size: 13.5px; font-weight: 600; }
  .bm-pick-chip button { width: 28px; height: 28px; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; }
  .bm-pick-chip button:hover { background: color-mix(in srgb, var(--text) 10%, transparent); color: var(--text); }
  .bm-pick-chip button:focus-visible { outline: 2px solid var(--accent); }
  .bm-search { display: flex; align-items: center; gap: 8px; padding: 0 12px; border-bottom: 1px solid var(--border); color: var(--muted); }
  .bm-search input { flex: 1; min-height: 46px; border: 0; background: none; color: var(--text); font: inherit; font-size: 16px; outline: none; }
  .bm-search:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .bm-options { max-height: 300px; overflow-y: auto; }
  .bm-opt-group { font-size: 12px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; padding: 12px 14px 6px; }
  .bm-dest { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 14px; cursor: pointer; font-size: 14px; }
  .bm-dest:hover { background: var(--surface-2); }
  .bm-dest input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); flex: none; }
  .bm-dest:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
  .bm-dest small { color: var(--muted); font-size: 12.5px; }
  .bm-dest-lock { color: var(--muted); display: flex; }
  .bm-more { font-size: 12.5px; color: var(--muted); padding: 6px 14px 12px; margin: 0; }
  .bm-plan { border: 1px solid var(--border); border-radius: 14px; background: var(--bg); padding: 16px; display: flex; flex-direction: column; gap: 12px; }
  .bm-plan-row { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; line-height: 1.45; }
  .bm-plan-row > svg { flex: none; color: var(--muted); margin-top: 1px; }
  .bm-plan-row small { display: block; color: var(--muted); font-size: 13px; }
  .bm-quote { margin: 0; padding: 10px 14px; border-left: 3px solid var(--accent); border-radius: 0 10px 10px 0; background: var(--surface-2);
    font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow-y: auto; }
  .bm-test { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .bm-test-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .bm-test-btn { min-height: 40px; padding: 0 14px; font-size: 14px; }
  .bm-test-out { border: 1px solid var(--border); border-radius: 12px; background: var(--surface-2); padding: 12px 14px; }
  .bm-test-out .bm-quote { margin-top: 8px; max-height: 260px; background: var(--bg); font-family: inherit; }
  .bm-test-note { font-size: 12.5px; color: var(--muted); }
  .bm-paused { font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 99px; background: var(--surface-2); color: var(--muted); }
`

// --- schedule words -------------------------------------------------------------

const SAMPLE_MONDAY = (d) => new Date(2024, 0, d) // 1 Jan 2024 was a Monday
const dayNames = (style) => {
  const f = new Intl.DateTimeFormat(undefined, { weekday: style })
  return EVERY_DAY.map((d) => f.format(SAMPLE_MONDAY(d)))
}
const SHORT_DAYS = dayNames('short')
const LONG_DAYS = dayNames('long')
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

export function describeDays(days = []) {
  const d = [...days].sort()
  if (same(d, EVERY_DAY)) return 'Every day'
  if (same(d, WEEKDAYS)) return 'Weekdays'
  if (same(d, [6, 7])) return 'Weekends'
  const names = d.map((n) => LONG_DAYS[n - 1])
  return `Every ${new Intl.ListFormat(undefined, { type: 'conjunction' }).format(names)}`
}

const timeLabel = (hhmm = '09:00') => {
  const [h, m] = hhmm.split(':').map(Number)
  return new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date(2024, 0, 1, h, m))
}

const describeEvery = (p) => (p.unit === 'minutes'
  ? `Every ${p.every} minute${p.every === 1 ? '' : 's'}`
  : p.every === 1 ? 'Every hour' : `Every ${p.every} hours`)

export function describeSchedule(p) {
  if (p.repeat !== 'interval') return `${describeDays(p.days)} at ${timeLabel(p.time)}`
  const days = describeDays(p.days)
  const parts = [describeEvery(p)]
  if (days !== 'Every day') parts.push(days[0].toLowerCase() + days.slice(1))
  if (p.window?.on) parts.push(`${timeLabel(p.window.from)}–${timeLabel(p.window.to)}`)
  return parts.join(', ')
}

const minutesOf = (hhmm) => { const [h, m] = (hhmm || '').split(':').map(Number); return h * 60 + m }

// Minutes after midnight it posts at on a chosen day. An interval counts
// from the start of its hours (or midnight), so every 10 minutes is :00, :10…
function dayMoments(p) {
  if (p.repeat !== 'interval') return [minutesOf(p.time || '09:00')]
  const step = (p.unit === 'minutes' ? 1 : 60) * p.every
  if (!(step >= 5)) return []
  const [start, end] = p.window?.on ? [minutesOf(p.window.from), minutesOf(p.window.to)] : [0, 1439]
  const out = []
  for (let t = start; t <= end; t += step) out.push(t)
  return out
}

const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone

// The next time it posts, when its schedule is in this device's time zone.
function nextRun(p, now = new Date()) {
  if (!p?.days?.length || p.tz !== LOCAL_TZ) return null
  const moments = dayMoments(p)
  for (let i = 0; i <= 7; i += 1) {
    for (const t of moments) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 0, t)
      if (d > now && p.days.includes(d.getDay() || 7)) return d
    }
  }
  return null
}

const whenLabel = (date) => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(date)

export const targetLabel = (t) => (t.type === 'channel' ? `#${t.name}` : t.name)
const listWords = (items) => new Intl.ListFormat(undefined, { type: 'conjunction' }).format(items)

// --- message and schedule fields (designer) -----------------------------------

export function PosterFields({ poster, onChange, token, name }) {
  const set = (fields) => onChange({ ...poster, ...fields })
  const toggleDay = (d) => set({ days: poster.days.includes(d) ? poster.days.filter((x) => x !== d) : [...poster.days, d].sort() })
  const agent = poster.mode === 'agent'
  const interval = poster.repeat === 'interval'
  const win = poster.window || { on: false, from: '09:00', to: '17:00' }
  const setWin = (fields) => set({ window: { ...win, ...fields } })
  const quick = [[10, 'minutes', '10 min'], [30, 'minutes', '30 min'], [1, 'hours', '1 hour'], [2, 'hours', '2 hours'], [4, 'hours', '4 hours']]
  return (
    <>
      <div className="bm-field">
        <span className="bm-label" id="bm-what">What it posts<span className="bm-req" aria-hidden="true"> *</span></span>
        <div className="bm-seg" role="radiogroup" aria-labelledby="bm-what">
          <button type="button" role="radio" aria-checked={agent} onClick={() => set({ mode: 'agent' })}><Sparkles width={16} height={16} />Möbius writes it each time</button>
          <button type="button" role="radio" aria-checked={!agent} onClick={() => set({ mode: 'text' })}>A message I write</button>
        </div>
        {agent ? (
          <>
            <textarea className="bm-input bm-textarea" value={poster.prompt} onChange={(e) => set({ prompt: e.target.value })}
              aria-label="What Möbius should write" required aria-required="true" placeholder="e.g. Write a short, upbeat Monday kickoff for the team with three priorities for the week."
              autoComplete="off" />
            <p className="bm-hint">Each time, your Möbius agent gets these instructions in a new chat and its answer is posted. You can open that chat in Möbius afterwards.</p>
            <PromptTest token={token} name={name} prompt={poster.prompt} tz={poster.tz} />
          </>
        ) : (
          <>
            <textarea className="bm-input bm-textarea" value={poster.text} onChange={(e) => set({ text: e.target.value })}
              aria-label="Message" required aria-required="true" placeholder="e.g. Good morning! Reply in this thread with what you did yesterday, what’s next, and anything blocking you."
              autoComplete="off" />
            <p className="bm-hint">Slack formatting works: **bold**, _italic_, links and :emoji:.</p>
          </>
        )}
      </div>
      <div className="bm-field">
        <span className="bm-label" id="bm-when">When</span>
        <div className="bm-seg" role="radiogroup" aria-labelledby="bm-when">
          <button type="button" role="radio" aria-checked={!interval} onClick={() => set({ repeat: 'days' })}><Calendar width={16} height={16} />At a set time</button>
          <button type="button" role="radio" aria-checked={interval} onClick={() => set({ repeat: 'interval' })}><Reload width={16} height={16} />Repeat every…</button>
        </div>
      </div>
      {interval && (
        <div className="bm-field">
          <span className="bm-label" id="bm-every">Repeat every</span>
          <span className="bm-time-row">
            <input className="bm-input bm-num" type="number" inputMode="numeric" enterKeyHint="done" aria-labelledby="bm-every"
              min={poster.unit === 'minutes' ? 5 : 1} max={poster.unit === 'minutes' ? 720 : 24} step={1}
              value={poster.every} onChange={(e) => set({ every: e.target.value === '' ? '' : Number(e.target.value) })} />
            <select className="bm-input bm-unit" value={poster.unit} aria-label="Unit" onChange={(e) => set(convertInterval(poster.every, poster.unit, e.target.value))}>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
            </select>
          </span>
          <div className="bm-quicks">
            {quick.map(([every, unit, label]) => (
              <button key={label} type="button" className="bm-quick" aria-pressed={poster.every === every && poster.unit === unit}
                onClick={() => set({ every, unit })}>{label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="bm-field">
        <span className="bm-label" id="bm-days">Days</span>
        <div className="bm-days" role="group" aria-labelledby="bm-days">
          {EVERY_DAY.map((d) => (
            <button key={d} type="button" className="bm-day" aria-pressed={poster.days.includes(d)} aria-label={LONG_DAYS[d - 1]}
              onClick={() => toggleDay(d)}>{SHORT_DAYS[d - 1]}</button>
          ))}
        </div>
        <div className="bm-quicks">
          <button type="button" className="bm-quick" onClick={() => set({ days: [...WEEKDAYS] })}>Weekdays</button>
          <button type="button" className="bm-quick" onClick={() => set({ days: [...EVERY_DAY] })}>Every day</button>
        </div>
      </div>
      {interval ? (
        <div className="bm-field">
          <label className="bm-check">
            <input type="checkbox" checked={win.on} onChange={(e) => setWin({ on: e.target.checked })} />
            <span>Only between certain hours</span>
          </label>
          {win.on && (
            <span className="bm-time-row">
              <input className="bm-input bm-time" type="time" aria-label="From" value={win.from} onChange={(e) => setWin({ from: e.target.value })} />
              <span aria-hidden="true">to</span>
              <input className="bm-input bm-time" type="time" aria-label="To" value={win.to} onChange={(e) => setWin({ to: e.target.value })} />
            </span>
          )}
        </div>
      ) : (
        <label className="bm-field">
          <span className="bm-label">Time</span>
          <input className="bm-input bm-time" type="time" value={poster.time} onChange={(e) => set({ time: e.target.value })} required />
        </label>
      )}
      <p className="bm-hint bm-sched" role="status">{poster.days.length && poster.every !== '' ? describeSchedule(poster) : 'Pick a day'} · {poster.tz.replace(/_/g, ' ')} time</p>
    </>
  )
}

// --- channels and people ------------------------------------------------------------

const lists = new Map() // appId -> loaded destinations, kept while the app is open

const openChat = (chatId) => window.parent.postMessage({ type: 'moebius:open-chat', chatId }, '*')

// Runs the instructions once, the way a scheduled post would, and shows what
// Möbius wrote. Nothing is posted to Slack.
function PromptTest({ token, name, prompt, tz }) {
  const [run, setRun] = useState(null) // { state: 'writing'|'done'|'skipped'|'failed', text?, chatId? }
  const abort = useRef(null)
  useEffect(() => () => abort.current?.abort(), [])
  const empty = !prompt?.trim()
  async function test() {
    abort.current?.abort()
    const ctrl = new AbortController()
    abort.current = ctrl
    let chatId = null
    setRun({ state: 'writing' })
    try {
      const out = await testPosterPrompt({ token, name: name || '', prompt, tz, signal: ctrl.signal,
        onChat: (id) => { chatId = id; if (!ctrl.signal.aborted) setRun({ state: 'writing', chatId: id }) } })
      if (ctrl.signal.aborted) return
      setRun(out.skipped != null ? { state: 'skipped', text: out.skipped, chatId } : { state: 'done', text: out.text, chatId })
    } catch (err) {
      if (!ctrl.signal.aborted) setRun({ state: 'failed', text: err?.message || 'The test didn’t finish.', chatId })
    }
  }
  const writing = run?.state === 'writing'
  const link = run?.chatId
    ? <button type="button" className="bm-link-btn" onClick={() => openChat(run.chatId)}>Open the chat</button>
    : null
  return (
    <div className="bm-test">
      <div className="bm-test-head">
        <button type="button" className="bm-btn outline bm-test-btn" onClick={test} disabled={empty || writing}
          title={empty ? 'Write the instructions first.' : undefined}>
          {writing ? <Reload width={16} height={16} className="bm-spin" /> : <Play width={16} height={16} />}
          {writing ? 'Möbius is writing…' : run ? 'Test again' : 'Test prompt'}
        </button>
        {!run && <span className="bm-test-note">{empty ? 'Write the instructions first.' : 'See what Möbius would post. Nothing goes to Slack.'}</span>}
        {writing && link}
      </div>
      {run && !writing && (
        <div className="bm-test-out" role="status">
          {run.state === 'done' && <><span className="bm-test-note">Test only, nothing was posted. Möbius would post:</span><pre className="bm-quote">{run.text}</pre></>}
          {run.state === 'skipped' && <span className="bm-test-note">Möbius would skip this post: {run.text}</span>}
          {run.state === 'failed' && <span className="bm-step-state warn"><Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />{run.text}</span>}
          {link && <div style={{ marginTop: 8 }}>{link}</div>}
        </div>
      )}
    </div>
  )
}

export function TargetPicker({ token, appId, name, value, onChange }) {
  const [dests, setDests] = useState(lists.get(appId) || null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  // `quiet` keeps the list on screen if a refresh fails; only a first load
  // (nothing to show yet) or an explicit retry replaces it with the error.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setError('')
    setRefreshing(true)
    try {
      const found = await listDestinations(token, appId)
      lists.set(appId, found)
      setDests(found)
      setError('')
    } catch (err) {
      const kind = err instanceof SlackProblem ? err.kind : ''
      if (!quiet || !lists.has(appId)) {
        setError(kind === 'vault' ? 'Install it in Slack first, then its channels and people show here.'
          : kind === 'token' ? 'Slack didn’t accept its bot token. Install it again in Slack.'
            : `Couldn’t load your channels and people. ${err?.message || ''}`)
      }
    }
    setRefreshing(false)
  }, [token, appId])

  useEffect(() => { if (!lists.has(appId)) load() }, [appId, load])
  // Coming back from Slack (say, after /invite in a private channel) reloads
  // the list, since Slack only lists private channels the app was added to.
  useEffect(() => {
    const off = window.mobius?.onVisibilityChange?.((visible) => { if (visible) load({ quiet: true }) })
    return () => { if (typeof off === 'function') off() }
  }, [load])

  const picked = new Set(value.map((t) => t.id))
  const toggle = (t) => onChange(picked.has(t.id) ? value.filter((v) => v.id !== t.id)
    : [...value, { id: t.id, name: t.name, type: t.type, ...(t.private ? { private: true } : {}) }])
  const q = query.trim().toLowerCase().replace(/^[#@]/, '')
  const match = (t) => !q || t.name.toLowerCase().includes(q) || (t.handle || '').toLowerCase().includes(q)
  const channels = useMemo(() => (dests?.channels || []).filter(match), [dests, q])
  const people = useMemo(() => (dests?.people || []).filter(match), [dests, q])

  const row = (t) => (
    <label className="bm-dest" key={t.id}>
      <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t)} />
      {t.type === 'channel'
        ? <span style={{ flex: 1 }}>#{t.name}</span>
        : <span style={{ flex: 1 }}>{t.name}{t.handle && t.handle !== t.name ? <small> @{t.handle}</small> : null}</span>}
      {t.private && <span className="bm-dest-lock" title="Private channel"><Lock width={14} height={14} /><span className="bm-visually-hidden">Private</span></span>}
    </label>
  )
  const group = (title, items) => (
    <>
      <div className="bm-opt-group">{title}</div>
      {items.slice(0, SHOWN).map(row)}
      {items.length > SHOWN && <p className="bm-more">{items.length - SHOWN} more. Search to find them.</p>}
      {!items.length && <p className="bm-more">{q ? 'No match.' : 'None found.'}</p>}
    </>
  )

  return (
    <div className="bm-picker">
      {value.length > 0 && (
        <div className="bm-picked" aria-label="Posts to">
          {value.map((t) => (
            <span className="bm-pick-chip" key={t.id}>{targetLabel(t)}
              <button type="button" aria-label={`Remove ${targetLabel(t)}`} onClick={() => toggle(t)}><X width={14} height={14} /></button>
            </span>
          ))}
        </div>
      )}
      {error ? (
        <div className="bm-plan-row" style={{ padding: 14 }} role="alert">
          <Warning width={16} height={16} /><span style={{ flex: 1 }}>{error}</span>
          <button type="button" className="bm-btn small outline" onClick={() => load()}>Try again</button>
        </div>
      ) : !dests ? (
        <p className="bm-more" style={{ padding: 14 }}><Reload width={14} height={14} className="bm-spin" style={{ verticalAlign: '-2px', marginRight: 6 }} />Loading your channels and people…</p>
      ) : (
        <>
          <div className="bm-search">
            <Search width={18} height={18} />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search channels and people"
              aria-label="Search channels and people" autoComplete="off" enterKeyHint="search" />
          </div>
          <div className="bm-options" role="group" aria-label="Channels and people">
            {group('Channels', channels)}
            {group('People', people)}
          </div>
        </>
      )}
      <p className="bm-more" style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
        Private channels show up here once you add it: in the channel, type <span className="bm-code">/invite</span> and pick {name}, then come back. People get it as a direct message from {name}.
        {dests && (
          <> <button type="button" className="bm-link-btn" onClick={() => load({ quiet: true })} disabled={refreshing}>
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button></>
        )}
      </p>
    </div>
  )
}

// --- the poster's page ----------------------------------------------------------------

function usePosterStatus(appId) {
  const store = window.mobius?.storage
  const [status, setStatus] = useState(null)
  const load = useCallback(async () => {
    try { setStatus(await store.get(`poster-${appId}.json`)) } catch { /* shown next time */ }
  }, [store, appId])
  useEffect(() => {
    load()
    const timer = setInterval(() => { if (window.mobius?.visible !== false) load() }, REFRESH_MS)
    const off = window.mobius?.onVisibilityChange?.((v) => { if (v) load() })
    return () => { clearInterval(timer); if (typeof off === 'function') off() }
  }, [load])
  return status
}

function LastPost({ last, origin }) {
  if (!last) return null
  const ok = last.results?.filter((r) => r.ok).length || 0
  const total = last.results?.length || 0
  const failed = (last.results || []).filter((r) => !r.ok)
  const when = whenLabel(new Date(last.at * 1000))
  const chat = last.chat_id ? <> <a className="bm-link" style={{ minHeight: 0, padding: 0 }} href={`${origin}/shell/?chat=${last.chat_id}`} target="_top">Open Möbius chat</a></> : null
  if (last.error) {
    return <p className="bm-step-state warn"><Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />{when}: {last.error}{chat}</p>
  }
  return (
    <p className={`bm-step-state${failed.length ? ' warn' : ' ok'}`}>
      {failed.length ? <Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> : null}
      Last posted {when} to {ok} of {total} {total === 1 ? 'place' : 'places'}.
      {failed.length > 0 && ` Didn’t reach ${listWords(failed.map((r) => `${r.name} (${r.detail})`))}.`}
      {chat}
    </p>
  )
}

export function PosterRun({ token, bot, busy, onSavePoster, onInstalled }) {
  const { appId } = bot
  const p = bot.poster
  const name = bot.manifest?.display_information?.name || appId
  const status = usePosterStatus(appId)
  const [tok, setTok] = useState({ state: 'checking' })
  const [targets, setTargets] = useState(p.targets)
  const recorded = useRef(false)
  const links = slackLinks(appId)

  useEffect(() => { setTargets(p.targets) }, [p.targets])

  const verify = useCallback(async () => {
    const t = await checkToken(token, appId, 'bot')
    setTok((prev) => (prev.state === 'asking' && t.state === 'missing' ? prev : t))
  }, [token, appId])
  useEffect(() => { verify() }, [verify])
  useEffect(() => {
    if (tok.state !== 'asking') return undefined
    const timer = setInterval(() => { if (window.mobius?.visible !== false) verify() }, 4000)
    return () => clearInterval(timer)
  }, [tok.state, verify])
  useEffect(() => {
    if (tok.state === 'ok' && !recorded.current) { recorded.current = true; if (!bot.checks?.installed || bot.needsReinstall) onInstalled(appId) }
  }, [tok.state, bot.checks, bot.needsReinstall, onInstalled, appId])

  async function askToken() {
    if (tok.state === 'ok' || tok.state === 'asking') return
    try {
      const answer = await requestKey(token, posterKeyRequest(appId, name))
      if (answer === 'denied') setTok({ state: 'error', detail: 'You said no to this earlier. In Settings › Keys, under “You said no”, press “Let it ask again”, then press Install in Slack again.' })
      else if (answer === 'paused') setTok({ state: 'error', detail: 'Slack Bot Maker is switched off for this token in Settings › Keys.' })
      else if (answer !== 'granted') setTok({ state: 'asking' })
      else setTok(await checkToken(token, appId, 'bot'))
    } catch (err) { setTok({ state: 'error', detail: err?.message || String(err) }) }
  }

  const installed = tok.state === 'ok' && !bot.needsReinstall
  const placed = p.targets.length > 0
  const settled = tok.state !== 'checking'
  const ready = installed && placed
  const next = p.enabled && ready ? nextRun(p) : null
  const posting = p.postNowAt && !(status?.handled_now >= p.postNowAt) && Date.now() - p.postNowAt < 10 * 60 * 1000

  const tokenLine = tok.state === 'ok' ? <p className="bm-step-state ok">{tok.detail}</p>
    : tok.state === 'asking' ? <p className="bm-step-state warn">Waiting for the bot token: paste it in the box over this window. This updates by itself.</p>
      : tok.state === 'refused' || tok.state === 'error' ? <p className="bm-step-state warn"><Warning width={14} height={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />{tok.detail}</p>
        : null

  return (
    <div className="bm-run" role="group" aria-label={`Set up ${name}`}>
      {!settled && <p className="bm-step-state">Checking with Slack…</p>}
      {settled && !ready && (
        <ol className="bm-steps2">
          <Step n={1} title="Install it in Slack" done={installed} now={!installed} warn={bot.needsReinstall} foldable={installed}>
            {bot.needsReinstall
              ? <p className="bm-step-state warn">Its permissions changed, so Slack needs you to install it again.</p>
              : !installed && <p className="bm-step-how">Press <b>Install in Slack</b> and allow it. Copy the <b>Bot User OAuth Token</b> (xoxb-…) Slack shows next, then paste it in the box waiting here.</p>}
            {tokenLine}
            {!installed && (
              <div className="bm-step-actions">
                <a className="bm-btn small" href={links.install} target="_blank" rel="noreferrer" onClick={askToken}>Install in Slack<ExternalLink width={14} height={14} /></a>
              </div>
            )}
          </Step>
          <Step n={2} title="Choose where it posts" done={placed} now={installed && !placed}>
            {!installed
              ? <p className="bm-step-how">Once it’s installed, pick the channels and people it posts to here. Slack only shows them to an installed app.</p>
              : (
                <>
                  <p className="bm-step-how">It posts {describeSchedule(p).toLowerCase()} to everything you tick.</p>
                  <TargetPicker token={token} appId={appId} name={name} value={targets} onChange={setTargets} />
                  <div className="bm-step-actions">
                    <button type="button" className="bm-btn small" disabled={!targets.length || busy}
                      onClick={() => onSavePoster(bot, { ...p, targets })}><Calendar width={16} height={16} />Save and schedule</button>
                  </div>
                </>
              )}
          </Step>
        </ol>
      )}
      {settled && ready && (
        <div className="bm-plan">
          <div className="bm-plan-row">
            <Calendar width={18} height={18} />
            <span style={{ flex: 1 }}>
              <b>{describeSchedule(p)}</b> {!p.enabled && <span className="bm-paused">Paused</span>}
              <small>{p.enabled ? (next ? `Next post ${whenLabel(next)}` : `${p.tz.replace(/_/g, ' ')} time`) : 'It won’t post until you resume it.'}</small>
            </span>
          </div>
          <div className="bm-plan-row">
            <Users width={18} height={18} />
            <span style={{ flex: 1 }}>To {listWords(p.targets.map(targetLabel))}</span>
          </div>
          {p.mode === 'agent'
            ? <div className="bm-plan-row"><Sparkles width={18} height={18} /><span style={{ flex: 1 }}>Möbius writes it each time from:<blockquote className="bm-quote" style={{ marginTop: 6 }}>{p.prompt}</blockquote></span></div>
            : <blockquote className="bm-quote">{p.text}</blockquote>}
          {posting
            ? <p className="bm-step-state"><Reload width={14} height={14} className="bm-spin" style={{ verticalAlign: '-2px', marginRight: 4 }} />Posting now{p.mode === 'agent' ? ': Möbius is writing it' : ''}. This updates by itself.</p>
            : <LastPost last={status?.last} origin={status?.origin || ''} />}
          <div className="bm-step-actions">
            <button type="button" className="bm-btn small" disabled={busy || posting} onClick={() => onSavePoster(bot, { ...p, postNowAt: Date.now() }, 'now')}>
              <Play width={16} height={16} />Post now</button>
            <button type="button" className="bm-btn small outline" disabled={busy} onClick={() => onSavePoster(bot, { ...p, enabled: !p.enabled })}>
              {p.enabled ? <><Pause width={16} height={16} />Pause</> : <><Play width={16} height={16} />Resume</>}</button>
          </div>
        </div>
      )}
    </div>
  )
}
