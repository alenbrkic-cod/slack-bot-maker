import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircleFilled, Key, Plus, Reload, Sparkles, Warning, X } from '@openai/apps-sdk-ui/components/Icon'
import { BackButton, ChoosePage, CREATE_CSS } from './CreatePages.jsx'
import {
  ABILITIES, CONFIG_TOKEN_PAGE, FIRST_KEY, PRESETS, SCRATCH_ABILITIES, SlackProblem,
  buildManifest, createApp, deleteApp, designFromManifest, designProblems,
  emptyDesign, emptyPoster, posterManifest, posterProblems, updateApp, validateManifest, withRunnerScopes,
} from './slack.js'
import { POSTER_CSS, PosterFields, PosterRun, TargetPicker, describeSchedule } from './Poster.jsx'
import { BOTS_CSS, BotList, BotPage } from './Bots.jsx'
import { EVENTS_CSS, EventPickers } from './Events.jsx'
import { BotRun, RUN_CSS } from './BotRun.jsx'
import { WORKSPACES_CSS, WorkspacePicker, useWorkspaces, workspaceHealth, workspaceName } from './Workspaces.jsx'

const BOTS_KEY = 'bots.json'

const CSS = `
  * { box-sizing: border-box; }
  .bm-root { min-height: 100%; background: var(--bg); color: var(--text); font-family: var(--font); padding: 24px 16px 56px; }
  .bm-wrap { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .bm-hero { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .bm-hero-mark { width: 48px; height: 48px; border-radius: 14px; flex: none; display: grid; place-items: center;
    color: var(--accent-fg); background: linear-gradient(135deg, var(--accent-fill), color-mix(in srgb, var(--accent-fill) 55%, #4A154B)); }
  .bm-hero h1 { font-size: 22px; margin: 0; font-weight: 700; letter-spacing: -0.01em; }
  .bm-hero p { margin: 2px 0 0; color: var(--muted); font-size: 14px; }
  .bm-status { margin-left: auto; font-size: 13px; font-weight: 600; padding: 6px 12px; border-radius: 99px;
    display: inline-flex; align-items: center; gap: 6px; background: var(--surface-2); color: var(--muted); }
  .bm-status.ok { color: var(--green-text); background: color-mix(in srgb, var(--green) 14%, transparent); }
  .bm-status.warn { color: var(--warning-text); background: color-mix(in srgb, var(--warning) 14%, transparent); }
  .bm-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .bm-card { background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 20px; }
  .bm-card h2 { font-size: 16px; margin: 0 0 4px; font-weight: 650; }
  .bm-card-sub { color: var(--muted); font-size: 13.5px; margin: 0 0 16px; line-height: 1.5; }
  .bm-steps { margin: 0 0 16px; padding-left: 22px; display: flex; flex-direction: column; gap: 8px; font-size: 14px; line-height: 1.5; }
  .bm-btn { min-height: 44px; padding: 0 16px; border-radius: 12px; border: 0; font: inherit; font-size: 14.5px;
    font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; text-decoration: none;
    background: var(--accent-fill); color: var(--accent-fg); }
  .bm-btn:hover:not(:disabled) { background: var(--accent-fill-hover); }
  .bm-btn.quiet { background: var(--surface-2); color: var(--text); }
  .bm-btn.danger { background: var(--danger-fill); color: var(--accent-fg); }
  .bm-btn:disabled { opacity: .55; cursor: default; }
  .bm-btn:focus-visible, .bm-chip:focus-visible, .bm-input:focus-visible,
  .bm-toggle:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  .bm-alert { border-radius: 14px; padding: 14px 16px; font-size: 14px; line-height: 1.5; display: flex; gap: 12px; align-items: flex-start; }
  .bm-alert.warn { background: color-mix(in srgb, var(--warning) 12%, var(--surface)); border: 1px solid color-mix(in srgb, var(--warning) 35%, transparent); }
  .bm-alert.bad { background: color-mix(in srgb, var(--danger) 10%, var(--surface)); border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent); }
  .bm-toast-region { position: fixed; left: 0; right: 0; bottom: calc(20px + env(safe-area-inset-bottom, 0px)); display: flex; justify-content: center; padding: 0 16px; pointer-events: none; z-index: 50; }
  .bm-toast { pointer-events: auto; display: flex; align-items: center; gap: 10px; max-width: 520px; padding: 6px 6px 6px 14px;
    border-radius: 14px; background: var(--text); color: var(--bg); font-size: 14px; line-height: 1.4;
    box-shadow: 0 10px 30px color-mix(in srgb, var(--text) 22%, transparent); animation: bm-toast-in 220ms cubic-bezier(.2,.8,.2,1); }
  .bm-toast.leaving { animation: bm-toast-out 180ms ease-in forwards; }
  .bm-toast-icon { flex: none; display: flex; color: var(--green); }
  .bm-toast-text { flex: 1; padding: 6px 0; }
  .bm-toast-close { flex: none; width: 36px; height: 36px; border: 0; border-radius: 10px; background: transparent; color: inherit; opacity: .7;
    display: grid; place-items: center; cursor: pointer; }
  .bm-toast-close:hover { opacity: 1; background: color-mix(in srgb, var(--bg) 14%, transparent); }
  .bm-toast-close:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; opacity: 1; }
  @keyframes bm-toast-in { from { opacity: 0; transform: translateY(12px) scale(.98); } to { opacity: 1; transform: none; } }
  @keyframes bm-toast-out { to { opacity: 0; transform: translateY(8px); } }
  @media (prefers-reduced-motion: reduce) {
    .bm-toast { animation: bm-fade-in 120ms linear; }
    .bm-toast.leaving { animation: bm-fade-out 120ms linear forwards; }
  }
  @keyframes bm-fade-in { from { opacity: 0; } }
  @keyframes bm-fade-out { to { opacity: 0; } }
  .bm-alert ul { margin: 6px 0 0; padding-left: 18px; }
  .bm-alert-icon { flex: none; margin-top: 1px; }
  .bm-alert a { color: var(--accent-text); }
  .bm-design { display: grid; gap: 24px; grid-template-columns: 1fr; }
  .bm-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 16px; }
  .bm-label { font-size: 13px; font-weight: 600; color: var(--muted); }
  .bm-req { color: var(--danger-text); }
  .bm-input { min-height: 44px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg);
    color: var(--text); font: inherit; font-size: 16px; padding: 10px 12px; width: 100%; }
  .bm-chips { display: flex; gap: 8px; flex-wrap: wrap; }
  .bm-chip { min-height: 44px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg); color: var(--text);
    font: inherit; font-size: 13.5px; padding: 6px 12px; cursor: pointer; text-align: left; display: flex; flex-direction: column; justify-content: center; }
  .bm-chip small { color: var(--muted); font-size: 12px; }
  .bm-chip[aria-pressed="true"] { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--bg)); }
  .bm-abilities { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
  .bm-toggle { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; cursor: pointer; border-top: 1px solid var(--border); background: var(--bg); }
  .bm-toggle:first-child { border-top: 0; }
  .bm-toggle input { width: 20px; height: 20px; margin: 2px 0 0; accent-color: var(--accent); flex: none; }
  .bm-toggle-title { display: block; font-size: 14px; font-weight: 600; }
  .bm-toggle-why { display: block; font-size: 12.5px; color: var(--muted); line-height: 1.4; margin-top: 2px; }
  .bm-hint { font-size: 12.5px; color: var(--muted); line-height: 1.45; margin: 6px 0 0; }
  .bm-missing { font-size: 13px; margin: 0 0 4px; }
  .bm-missing ul { margin: 4px 0 0; padding-left: 18px; }
  .bm-preview { display: flex; flex-direction: column; gap: 14px; }
  .bm-avatar { border-radius: 9px; flex: none; color: #fff; font-weight: 700; display: grid; place-items: center; }
  .bm-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; background: var(--surface-2);
    border-radius: 6px; padding: 1px 6px; white-space: nowrap; }
  .bm-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 4px; }
  .bm-empty { color: var(--muted); font-size: 14px; margin: 0; line-height: 1.5; }
  .bm-spin { animation: bm-spin 1s linear infinite; }
  @keyframes bm-spin { to { transform: rotate(360deg) } }
  @media (prefers-reduced-motion: reduce) { .bm-spin { animation: none; } }
  .bm-card-head { display: flex; gap: 12px; align-items: flex-start; flex-wrap: wrap; }
  .bm-card-head > div { flex: 1; min-width: 220px; }
  ${BOTS_CSS}
  ${CREATE_CSS}
  ${WORKSPACES_CSS}
  ${EVENTS_CSS}
  ${RUN_CSS}
  ${POSTER_CSS}
  .bm-tabs { display: flex; gap: 2px; padding: 3px; border-radius: 12px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--border); align-self: flex-start; max-width: 100%; }
  .bm-tab { min-height: 44px; padding: 0 18px; border: 0; border-radius: 9px; background: transparent; color: var(--muted);
    font: inherit; font-size: 14px; font-weight: 650; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; transition: background .15s, color .15s; }
  @media (hover: hover) { .bm-tab:hover { color: var(--text); } }
  .bm-tab[aria-selected="true"] { background: var(--bg); color: var(--text); box-shadow: 0 1px 3px rgba(0, 0, 0, .18); }
  .bm-tab:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-tab-count { font-size: 12px; font-weight: 700; min-width: 20px; padding: 1px 6px; border-radius: 99px; background: var(--surface-2); color: var(--muted); }
  .bm-tab[aria-selected="true"] .bm-tab-count { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-text); }
  .bm-panel { display: flex; flex-direction: column; gap: 16px; }
  .bm-panel:focus-visible { outline: none; }
  @media (prefers-reduced-motion: reduce) { .bm-tab { transition: none; } }
  @media (max-width: 520px) { .bm-tabs { align-self: stretch; } .bm-tab { flex: 1; justify-content: center; padding: 0 10px; } }
  /* A greyed button gets no pointer events, so its wrapper carries the hover tip. */
  .bm-why { position: relative; display: inline-flex; }
  .bm-tip { position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 5; width: max-content; max-width: 280px;
    padding: 8px 10px; border-radius: 10px; background: var(--surface-2); color: var(--text); border: 1px solid var(--border);
    box-shadow: 0 6px 20px rgb(0 0 0 / .25); font-size: 13px; line-height: 1.4; text-align: left;
    opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .12s ease; }
  .bm-tip ul { margin: 4px 0 0; padding-left: 18px; }
  .bm-why:hover .bm-tip { opacity: 1; visibility: visible; }
  @media (prefers-reduced-motion: reduce) { .bm-tip { transition: none; } }
`

// Wraps a button that may be greyed out; while `reasons` is non-empty,
// hovering it shows why. Touch screens rely on the visible list instead.
function WhyDisabled({ reasons, children }) {
  if (!reasons.length) return children
  return (
    <span className="bm-why">
      {children}
      <span className="bm-tip" aria-hidden="true">
        {reasons.length === 1 ? reasons[0] : <>Still missing:<ul>{reasons.map((r) => <li key={r}>{r}</li>)}</ul></>}
      </span>
    </span>
  )
}

const smooth = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

function ProblemAlert({ problem, onDismiss, workspaceLabel }) {
  if (!problem) return null
  const tone = problem.kind === 'manifest' || problem.kind === 'slack' ? 'bad' : 'warn'
  return (
    <div className={`bm-alert ${tone}`} role="alert">
      <span className="bm-alert-icon"><Warning width={18} height={18} /></span>
      <div style={{ flex: 1 }}>
        {problem.message}
        {problem.kind === 'token' && (
          <> Generate a new one{workspaceLabel ? <> for <b>{workspaceLabel}</b></> : null} under <b>Your App Configuration Tokens</b> on{' '}
            <a href={CONFIG_TOKEN_PAGE} target="_blank" rel="noreferrer">Slack’s apps page</a>, then replace the value of{' '}
            <span className="bm-code">{problem.key || FIRST_KEY}</span> in Möbius <b>Settings › Keys</b>.</>
        )}
        {problem.details?.length > 0 && <ul>{problem.details.map((d) => <li key={d}>{d}</li>)}</ul>}
      </div>
      {onDismiss && <button type="button" className="bm-btn quiet" onClick={onDismiss}>OK</button>}
    </div>
  )
}

// A short-lived confirmation that floats at the bottom and leaves by itself.
// Problems stay as inline alerts, since they carry steps to follow. Hovering
// or focusing the toast holds it so a longer message can be read.
const TOAST_EXIT_MS = 180
function useToast() {
  const [toast, setToast] = useState(null) // { id, message, leaving }
  const timer = useRef(null)
  const held = useRef(false)
  const clear = () => { clearTimeout(timer.current); timer.current = null }
  const dismiss = useCallback(() => {
    clear()
    setToast((t) => (t ? { ...t, leaving: true } : t))
    timer.current = setTimeout(() => setToast(null), TOAST_EXIT_MS)
  }, [])
  const arm = useCallback((message) => {
    clear()
    if (!held.current) timer.current = setTimeout(dismiss, Math.min(9000, 3500 + message.length * 45))
  }, [dismiss])
  const show = useCallback((message) => { setToast({ id: Date.now(), message, leaving: false }); arm(message) }, [arm])
  const hold = useCallback((on) => {
    held.current = on
    if (on) clear()
    else setToast((t) => { if (t && !t.leaving) arm(t.message); return t })
  }, [arm])
  useEffect(() => clear, [])
  return { toast, show, dismiss, hold }
}

function Toast({ toast, onClose, onHold }) {
  return (
    <div className="bm-toast-region" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className={`bm-toast${toast.leaving ? ' leaving' : ''}`}
          onMouseEnter={() => onHold(true)} onMouseLeave={() => onHold(false)}
          onFocus={() => onHold(true)} onBlur={() => onHold(false)}>
          <span className="bm-toast-icon"><CheckCircleFilled width={18} height={18} /></span>
          <span className="bm-toast-text">{toast.message}</span>
          <button type="button" className="bm-toast-close" aria-label="Dismiss" onClick={onClose}><X width={16} height={16} /></button>
        </div>
      )}
    </div>
  )
}

const TABS = [
  { id: 'bots', label: 'Your apps' },
  { id: 'create', label: 'Create new app' },
]

export default function App({ token }) {
  const store = window.mobius?.storage
  const [notice, setNotice] = useState(null)
  const { toast, show: showToast, dismiss: dismissToast, hold: holdToast } = useToast()
  const workspaces = useWorkspaces(token, setNotice)
  const { list: wsList, states: wsStates } = workspaces
  const [bots, setBots] = useState([])
  const [tab, setTab] = useState('bots')
  // Create tab: which page shows, the chosen start, and its unfinished work,
  // all kept while the owner looks at the other tab.
  const [createStep, setCreateStep] = useState('choose') // choose | design
  const [choice, setChoice] = useState('bridge')
  const [draft, setDraft] = useState(emptyDesign)
  const [draftWs, setDraftWs] = useState(null) // workspace key the new bot goes to
  // Your bots tab: the bot being edited, if any, and its design.
  const [openId, setOpenId] = useState(null) // appId whose page shows
  const [editing, setEditing] = useState(null) // appId
  const [editDraft, setEditDraft] = useState(emptyDesign)
  const [busy, setBusy] = useState(null) // 'check' | 'create' | 'save' | appId
  const [why, setWhy] = useState(false) // a press on a poster's button that isn't ready yet: list what's missing
  const tabRefs = useRef({})
  const topRef = useRef(null)
  const navRef = useRef(null)

  const fail = useCallback((err) => {
    const problem = err instanceof SlackProblem ? err : new SlackProblem('network', String(err?.message || err))
    if (problem.key && problem.kind === 'token') workspaces.markToken(problem.key, false)
    if (problem.key && problem.kind === 'vault') workspaces.markOff(problem.key)
    setNotice({ kind: problem.kind, message: problem.message, details: problem.details, key: problem.key })
    // The problem shows above the tabs; bring it into view from a long form.
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ behavior: smooth(), block: 'start' }))
  }, [workspaces.markToken, workspaces.markOff])

  const saveBots = useCallback(async (next) => {
    setBots(next)
    try { await store.set(BOTS_KEY, next) } catch { setNotice({ kind: 'warn', message: 'Couldn’t save your bot list. It’s kept for now and will save on the next change.' }) }
  }, [store])

  useEffect(() => {
    store.get(BOTS_KEY).then((saved) => { if (Array.isArray(saved)) setBots(saved) }).catch(() => {})
    return store.subscribe(BOTS_KEY, (v) => { if (Array.isArray(v)) setBots(v) })
  }, [store])

  // A new bot goes to the first working workspace unless the owner picks another.
  const health = (key) => workspaceHealth(wsStates[key])
  const firstReady = (wsList.find((w) => health(w.key) === 'ok') || wsList[0])?.key || null
  useEffect(() => {
    if (!draftWs || !wsList.some((w) => w.key === draftWs)) setDraftWs(firstReady)
  }, [wsList, firstReady, draftWs])

  const botKey = (bot) => bot?.workspaceKey || FIRST_KEY
  const nameOf = (key) => workspaceName(wsList.find((w) => w.key === key), wsList)

  // Before a Slack call: a workspace that isn't connected asks the owner.
  async function ready(key) {
    if (!key) { setNotice({ kind: 'warn', message: 'Pick a workspace first.' }); return false }
    const h = health(key)
    if (h === 'off' || h === 'waiting') { setNotice(null); await workspaces.ask(key); return false }
    return true
  }

  const editingBot = editing ? bots.find((b) => b.appId === editing) : null
  const openBot = openId ? bots.find((b) => b.appId === openId) : null

  const toTop = () => topRef.current?.scrollIntoView({ behavior: smooth(), block: 'start' })

  // A bot's page opens at once with its own back arrow; the phone's back
  // gesture also returns to the list when the shell can take it.
  function openPage(appId) {
    navRef.current?.close()
    setOpenId(appId); setEditing(null); setNotice(null); toTop()
    const handle = window.mobius?.nav?.open?.('bot-page', {
      onBack: () => { navRef.current = null; setOpenId(null); setEditing(null) },
      onForward: () => { navRef.current = handle; setOpenId(appId) },
    })
    navRef.current = handle || null
    handle?.outcome?.then(({ status }) => { if (status !== 'owned' && navRef.current === handle) navRef.current = null })
  }

  function closePage() {
    navRef.current?.close()
    navRef.current = null
    setOpenId(null); setEditing(null)
  }
  const readyCount = wsList.filter((w) => health(w.key) === 'ok').length

  function goTo(next) {
    setTab(next)
    topRef.current?.scrollIntoView({ behavior: smooth(), block: 'start' })
  }

  function onTabKey(event) {
    const i = TABS.findIndex((t) => t.id === tab)
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = TABS[(i + step + TABS.length) % TABS.length].id
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  // Creates the designed bot in Slack; on success the create tab starts
  // fresh and the new bot's remaining steps are shown.
  async function createDesigned(made) {
    const key = draftWs
    if (!(await ready(key))) return
    setBusy('create'); setNotice(null)
    try {
      await validateManifest(token, key, made)
      const result = await createApp(token, key, made)
      workspaces.markToken(key, true)
      const entry = { appId: result.app_id, workspaceKey: key, createdAt: Date.now(), manifest: made, checks: {} }
      if (draft.kind === 'poster') Object.assign(entry, { kind: 'poster', poster: { ...draft.poster, since: Date.now() } })
      await saveBots([entry, ...bots])
      setCreateStep('choose'); setDraft(emptyDesign())
      goTo('bots')
      openPage(result.app_id)
      showToast(`${made.display_information.name} now exists in ${nameOf(key)}. ${draft.kind === 'poster' ? 'Install it, then pick where it posts.' : 'Finish its steps below to switch it on.'}`)
    } catch (err) { fail(err) }
    setBusy(null)
  }

  function startFrom(start) {
    setNotice(null)
    const preset = PRESETS.find((p) => p.id === start)
    setWhy(false)
    if (start === 'poster') setDraft({ ...emptyDesign(), color: '#0F766E', abilities: [], kind: 'poster', poster: emptyPoster() })
    else setDraft({ ...emptyDesign(), abilities: [...(preset ? preset.abilities : SCRATCH_ABILITIES)] })
    setCreateStep('design')
  }

  async function check(made, key) {
    if (!(await ready(key))) return
    setBusy('check'); setNotice(null)
    try { await validateManifest(token, key, made); workspaces.markToken(key, true); showToast('Slack is happy with these settings.') } catch (err) { fail(err) }
    setBusy(null)
  }

  // Sends a changed manifest to Slack; new permissions mean a reinstall.
  async function pushManifest(bot, made, extra = {}) {
    const key = botKey(bot)
    if (!(await ready(key))) return false
    setBusy('save'); setNotice(null)
    try {
      await validateManifest(token, key, made)
      const result = await updateApp(token, key, bot.appId, made)
      const reinstall = !!result.permissions_updated
      await saveBots(bots.map((b) => (b.appId === bot.appId
        ? { ...b, ...extra, manifest: made, needsReinstall: reinstall || b.needsReinstall, checks: reinstall ? { ...b.checks, installed: false } : b.checks }
        : b)))
      showToast(reinstall ? 'Saved. Its permissions changed, so reinstall it in Slack (step 1).' : 'Saved in Slack.')
      return true
    } catch (err) { fail(err); return false } finally { setBusy(null) }
  }

  async function save(made) {
    if (editingBot.kind === 'poster') return savePosterEdit(made)
    if (await pushManifest(editingBot, made)) setEditing(null)
  }

  // A poster's schedule restarts from now when its days, time or pause change,
  // so a time that already passed today never fires late.
  const withSince = (before, next) => {
    const moved = ['enabled', 'repeat', 'time', 'every', 'unit', 'tz'].some((k) => before?.[k] !== next[k])
      || (before?.days || []).join() !== next.days.join()
      || JSON.stringify(before?.window || null) !== JSON.stringify(next.window || null)
    return moved ? { ...next, since: Date.now() } : { ...next, since: before?.since || Date.now() }
  }

  // Only a new name or colour goes to Slack; message, schedule and places
  // are this app's own, so they save even while the configuration token is out.
  async function savePosterEdit(made) {
    const bot = editingBot
    const poster = withSince(bot.poster, editDraft.poster)
    if (JSON.stringify(made) !== JSON.stringify(bot.manifest)) {
      if (await pushManifest(bot, made, { poster })) setEditing(null)
      return
    }
    await saveBots(bots.map((b) => (b.appId === bot.appId ? { ...b, poster } : b)))
    setEditing(null)
    showToast('Saved.')
  }

  async function savePoster(bot, next, reason) {
    const poster = withSince(bot.poster, next)
    await saveBots(bots.map((b) => (b.appId === bot.appId ? { ...b, poster } : b)))
    const name = designFromManifest(bot.manifest).name
    showToast(reason === 'now' ? `${name} posts within a minute.`
      : !bot.poster.targets.length && poster.targets.length ? `Scheduled: ${describeSchedule(poster)}.`
        : poster.enabled !== bot.poster.enabled ? (poster.enabled ? `${name} is back on its schedule.` : `Paused. ${name} won’t post until you resume it.`)
          : 'Saved.')
  }

  const addRunnerScopes = (bot) => pushManifest(bot, withRunnerScopes(bot.manifest))

  function edit(bot) {
    setWhy(false)
    const design = designFromManifest(bot.manifest)
    setEditing(bot.appId); setNotice(null)
    setEditDraft(bot.kind === 'poster' ? { ...design, kind: 'poster', poster: { ...emptyPoster(), ...bot.poster } } : design)
    toTop()
  }

  async function remove(bot) {
    if (!(await ready(botKey(bot)))) return
    setBusy(bot.appId); setNotice(null)
    try {
      await deleteApp(token, botKey(bot), bot.appId)
      await saveBots(bots.filter((b) => b.appId !== bot.appId))
      if (openId === bot.appId) closePage()
      showToast(`${designFromManifest(bot.manifest).name} was deleted from Slack.`)
    } catch (err) { fail(err) }
    setBusy(null)
  }

  // The runner job starts or stops a bot within about a minute of this.
  function setRun(appId, run) {
    saveBots(bots.map((b) => (b.appId === appId ? { ...b, run } : b)))
  }

  // Working tokens prove both of Slack's setup steps are done.
  function tokensChecked(appId) {
    saveBots(bots.map((b) => (b.appId === appId
      ? { ...b, tokensChecked: true, needsReinstall: false, checks: { ...b.checks, installed: true, appToken: true } }
      : b)))
  }

  function reinstalled(appId) {
    saveBots(bots.map((b) => (b.appId === appId ? { ...b, needsReinstall: false, checks: { ...b.checks, installed: true } } : b)))
  }

  // The designer, used for a new bot (Create tab) and for editing (Your bots).
  function renderDesigner(args) {
    return args.design.kind === 'poster' ? renderPosterDesigner(args) : renderBotDesigner(args)
  }

  // A poster's designer: its name, what it posts and when; where it posts
  // once Slack can list channels (after it is installed).
  function renderPosterDesigner({ design, setDesign, base, mode }) {
    const made = posterManifest(design, base)
    const problems = posterProblems(design)
    const wsKey = mode === 'edit' ? botKey(editingBot) : draftWs
    const wsHealth = health(wsKey)
    // The buttons stay pressable: a press that can't go ahead says exactly
    // what is still missing, beside the button, instead of a silent grey one.
    const blockers = [
      ...(mode === 'new' && !wsKey ? ['Pick a workspace.'] : []),
      ...(mode === 'new' && wsHealth === 'checking' ? ['Still checking the workspace with Slack. Try again in a moment.'] : []),
      ...problems,
    ]
    const press = (go) => () => { if (blockers.length) { setWhy(true); return } setWhy(false); go() }
    const canAct = !busy
    const patch = (fields) => setDesign((d) => ({ ...d, ...fields }))
    const setPoster = (poster) => setDesign((d) => ({ ...d, poster }))
    return (
      <section className="bm-card" aria-labelledby="bm-design">
        <div className="bm-page-head">
          {mode === 'new'
            ? <BackButton onClick={() => setCreateStep('choose')} label="Back to the start options" />
            : <BackButton onClick={() => setEditing(null)} label="Back to the poster" />}
          <h2 id="bm-design">{mode === 'edit' ? `Edit ${designFromManifest(base).name}` : 'Create a scheduled poster'}</h2>
        </div>
        <p className="bm-card-sub" style={{ marginTop: -16 }}>{mode === 'edit'
          ? 'Message, days, time and places save here at once. A new name also goes to Slack.'
          : 'A Slack app that posts your message on a schedule. It never listens or replies, so it needs just one token from Slack.'}</p>
        <div className="bm-design">
          <div>
            <label className="bm-field">
              <span className="bm-label">App name<span className="bm-req" aria-hidden="true"> *</span></span>
              <input className="bm-input" value={design.name} onChange={(e) => patch({ name: e.target.value })}
                placeholder="e.g. Standup reminder" maxLength={35} autoComplete="off" enterKeyHint="next" required aria-required="true" />
            </label>
            {mode === 'new'
              ? <WorkspacePicker workspaces={workspaces} value={draftWs} onChange={setDraftWs} usedKeys={bots.map(botKey)} />
              : (
                <div className="bm-field">
                  <span className="bm-label">Workspace</span>
                  <span style={{ fontSize: 15 }}>{nameOf(wsKey)}</span>
                </div>
              )}
            <PosterFields poster={design.poster} onChange={setPoster} token={token} name={design.name} />
            <div className="bm-field">
              <span className="bm-label">Where it posts</span>
              {mode === 'edit'
                ? <TargetPicker token={token} appId={editingBot.appId} name={design.name || 'it'} value={design.poster.targets}
                    onChange={(targets) => setPoster({ ...design.poster, targets })} />
                : <p className="bm-hint" style={{ marginTop: 0 }}>Right after it’s created and installed in Slack, you pick its channels and people. Slack only shows them to an installed app.</p>}
            </div>
          </div>
          <aside className="bm-preview">
            {why && blockers.length > 0 ? (
              <div className="bm-alert warn" role="alert" id="bm-missing">
                <span className="bm-alert-icon"><Warning width={18} height={18} /></span>
                <div style={{ flex: 1 }}>Almost there. Still missing:<ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>
              </div>
            ) : mode === 'new' && blockers.length > 0 && (
              // Create stays off until everything required is filled; this
              // says what, so a greyed button is never a mystery.
              <div className="bm-hint bm-missing" id="bm-missing" role="note">
                To create it, fill in:<ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
              </div>
            )}
            {mode === 'new' && (wsHealth === 'off' || wsHealth === 'waiting') && <p className="bm-hint">Pressing Create first asks you to connect {nameOf(wsKey)}.</p>}
            <div className="bm-actions">
              {mode === 'edit' ? (
                <>
                  <button type="button" className="bm-btn" onClick={press(() => save(made))} disabled={!canAct}>
                    {busy === 'save' ? <Reload width={18} height={18} className="bm-spin" /> : <CheckCircleFilled width={18} height={18} />}
                    {busy === 'save' ? 'Saving…' : 'Save'}
                  </button>
                  <button type="button" className="bm-btn outline" onClick={() => setEditing(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" className="bm-btn outline" onClick={press(() => check(made, wsKey))} disabled={!canAct}>
                    {busy === 'check' ? 'Checking…' : 'Check with Slack'}
                  </button>
                  <WhyDisabled reasons={busy ? [] : blockers}>
                    <button type="button" className="bm-btn" onClick={() => createDesigned(made)} disabled={!canAct || blockers.length > 0}
                      aria-describedby={blockers.length ? 'bm-missing' : undefined}>
                      {busy === 'create' ? <Reload width={18} height={18} className="bm-spin" /> : <Plus width={18} height={18} />}
                      {busy === 'create' ? 'Creating…' : 'Create in Slack'}
                    </button>
                  </WhyDisabled>
                </>
              )}
            </div>
          </aside>
        </div>
      </section>
    )
  }

  function renderBotDesigner({ design, setDesign, base, mode }) {
    const made = buildManifest(design, base)
    const problems = designProblems(design)
    const wsKey = mode === 'edit' ? botKey(editingBot) : draftWs
    const wsHealth = health(wsKey)
    const canAct = !!wsKey && wsHealth !== 'checking' && !problems.length && !busy
    // Why the buttons are greyed out, for their hover tip.
    const reasons = busy ? [] : [
      ...(!wsKey ? ['Pick a workspace.'] : []),
      ...(wsKey && wsHealth === 'checking' ? ['Still checking the workspace with Slack. Try again in a moment.'] : []),
      ...problems,
    ]
    const patch = (fields) => setDesign((d) => ({ ...d, ...fields }))
    const toggleAbility = (id) => setDesign((d) => ({
      ...d, abilities: d.abilities.includes(id) ? d.abilities.filter((a) => a !== id) : [...d.abilities, id],
    }))
    const preset = PRESETS.find((p) => p.id === choice)
    return (
      <section className="bm-card" aria-labelledby="bm-design">
        <div className="bm-page-head">
          {mode === 'new'
            ? <BackButton onClick={() => setCreateStep('choose')} label="Back to the start options" />
            : <BackButton onClick={() => setEditing(null)} label="Back to the bot" />}
          <h2 id="bm-design">{mode === 'edit' ? `Edit ${designFromManifest(base).name}` : 'Create new app'}</h2>
        </div>
        <p className="bm-card-sub" style={{ marginTop: -16 }}>{mode === 'edit'
          ? 'Changes go straight to Slack when you save. Anything this designer doesn’t manage, such as slash commands, is kept.'
          : preset ? `Starting from the ${preset.title} template. Adjust anything.` : 'Starting from scratch. Name it and pick what it can do.'}</p>
        <div className="bm-design">
          <div>
            <label className="bm-field">
              <span className="bm-label">App name<span className="bm-req" aria-hidden="true"> *</span></span>
              <input className="bm-input" value={design.name} onChange={(e) => patch({ name: e.target.value })}
                placeholder="e.g. Möbius" maxLength={35} autoComplete="off" enterKeyHint="next" required aria-required="true" />
            </label>
            {mode === 'new'
              ? <WorkspacePicker workspaces={workspaces} value={draftWs} onChange={setDraftWs} usedKeys={bots.map(botKey)} />
              : (
                <div className="bm-field">
                  <span className="bm-label">Workspace</span>
                  <span style={{ fontSize: 15 }}>{nameOf(wsKey)}</span>
                </div>
              )}
            <div className="bm-field">
              <span className="bm-label">What it can do</span>
              <div className="bm-abilities">
                {ABILITIES.map((a) => (
                  <label key={a.id} className="bm-toggle">
                    <input type="checkbox" checked={design.abilities.includes(a.id)} onChange={() => toggleAbility(a.id)} />
                    <span><span className="bm-toggle-title">{a.title}</span><span className="bm-toggle-why">{a.why}</span></span>
                  </label>
                ))}
              </div>
            </div>
            <EventPickers design={design} setDesign={setDesign} />
          </div>

          <aside className="bm-preview">
            {problems.length > 0 && <p className="bm-hint" role="note">{problems[0]}</p>}
            {(wsHealth === 'off' || wsHealth === 'waiting') && <p className="bm-hint">Pressing {mode === 'edit' ? 'Save' : 'Create'} first asks you to connect {nameOf(wsKey)}.</p>}
            <div className="bm-actions">
              {mode === 'edit' ? (
                <>
                  <WhyDisabled reasons={reasons}>
                    <button type="button" className="bm-btn" onClick={() => save(made)} disabled={!canAct}>
                      {busy === 'save' ? <Reload width={18} height={18} className="bm-spin" /> : <CheckCircleFilled width={18} height={18} />}
                      {busy === 'save' ? 'Saving…' : 'Save to Slack'}
                    </button>
                  </WhyDisabled>
                  <button type="button" className="bm-btn outline" onClick={() => setEditing(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <WhyDisabled reasons={reasons}>
                    <button type="button" className="bm-btn outline" onClick={() => check(made, wsKey)} disabled={!canAct}>
                      {busy === 'check' ? 'Checking…' : 'Check with Slack'}
                    </button>
                  </WhyDisabled>
                  <WhyDisabled reasons={reasons}>
                    <button type="button" className="bm-btn" onClick={() => createDesigned(made)} disabled={!canAct}>
                      {busy === 'create' ? <Reload width={18} height={18} className="bm-spin" /> : <Plus width={18} height={18} />}
                      {busy === 'create' ? 'Creating…' : 'Create bot in Slack'}
                    </button>
                  </WhyDisabled>
                </>
              )}
            </div>
          </aside>
        </div>
      </section>
    )
  }

  const healths = wsList.map((w) => health(w.key))
  const status = readyCount
    ? { tone: 'ok', text: readyCount > 1 ? `${readyCount} workspaces connected` : 'Connected to Slack' }
    : healths.includes('waiting') ? { tone: 'warn', text: 'Waiting for you' }
      : healths.includes('expired') ? { tone: 'warn', text: 'Token expired' }
        : healths.includes('checking') ? { tone: '', text: 'Checking…' } : { tone: '', text: 'Not connected' }
  // Nothing works yet: the first workspace's connect card leads the page.
  const firstWs = wsList[0]
  const showConnectCard = workspaces.loaded && wsList.length > 0 && healths.every((h) => h === 'off' || h === 'waiting')
  const expired = wsList.filter((w) => health(w.key) === 'expired')

  return (
    <div className="bm-root">
      <style>{CSS}</style>
      <div className="bm-wrap" ref={topRef}>
        <header className="bm-hero">
          <span className="bm-hero-mark"><Sparkles width={24} height={24} /></span>
          <div>
            <h1>Slack Bot Maker</h1>
            <p>Design a Slack bot or scheduled poster here, and it’s created in your workspace in one step.</p>
          </div>
          <span className={`bm-status ${status.tone}`} role="status"><span className="bm-dot" />{status.text}</span>
        </header>

        {showConnectCard && (
          <section className="bm-card" aria-labelledby="bm-connect">
            <h2 id="bm-connect">Connect your Slack workspace</h2>
            <p className="bm-card-sub">Bots are created with a Slack <b>configuration token</b>. It stays in your Möbius key vault and is only ever sent to slack.com. This app never sees it.</p>
            <ol className="bm-steps">
              <li>Open <a href={CONFIG_TOKEN_PAGE} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-text)' }}>Slack’s apps page</a>, scroll to <b>Your App Configuration Tokens</b> and press <b>Generate Token</b>.</li>
              <li>Pick the workspace for your bots, then copy the <b>Access Token</b> (it starts with <span className="bm-code">xoxe.xoxp-</span>).</li>
              <li>Press <b>Connect Slack</b> below. Möbius asks you to allow it, and that’s where you paste the token.</li>
            </ol>
            <div className="bm-row">
              <button type="button" className="bm-btn" onClick={() => { setNotice(null); workspaces.ask(firstWs.key) }}>
                {health(firstWs.key) === 'waiting' ? <Reload width={18} height={18} className="bm-spin" /> : <Key width={18} height={18} />}
                {health(firstWs.key) === 'waiting' ? 'Waiting for your approval…' : 'Connect Slack'}
              </button>
            </div>
            <p className="bm-hint">Slack’s configuration tokens last 12 hours. When one runs out, this app tells you and you paste a fresh one in Settings › Keys.</p>
          </section>
        )}

        <div className="bm-tabs" role="tablist" aria-label="Slack Bot Maker" onKeyDown={onTabKey}>
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`bm-tab-${t.id}`} aria-controls={`bm-panel-${t.id}`}
              aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} className="bm-tab"
              ref={(el) => { tabRefs.current[t.id] = el }}
              onClick={() => { if (t.id === 'bots' && tab === 'bots' && openId) closePage(); setTab(t.id) }}>
              {t.id === 'create' && <Plus width={16} height={16} />}
              {t.label}
              {t.id === 'bots' && <span className="bm-tab-count">{bots.length}</span>}
            </button>
          ))}
        </div>

        {expired.filter((w) => !(notice?.kind === 'token' && notice.key === w.key)).map((w) => (
          <ProblemAlert key={w.key} workspaceLabel={nameOf(w.key)}
            problem={{ kind: 'token', key: w.key, message: `The Slack configuration token for ${nameOf(w.key)} no longer works. They last 12 hours.` }} />
        ))}
        <ProblemAlert problem={notice} onDismiss={() => setNotice(null)} workspaceLabel={notice?.key ? nameOf(notice.key) : null} />

        <div className="bm-panel" role="tabpanel" id={`bm-panel-${tab}`} aria-labelledby={`bm-tab-${tab}`}>
          {tab === 'bots' && editingBot && (
            renderDesigner({ design: editDraft, setDesign: setEditDraft, base: editingBot.manifest, mode: 'edit' })
          )}
          {tab === 'bots' && !editingBot && openBot && (
            <BotPage bot={openBot} busyId={typeof busy === 'string' && busy.startsWith('A') ? busy : null}
              workspaceOf={(bot) => nameOf(botKey(bot))}
              onBack={closePage} onEdit={edit} onDelete={remove} onStop={(bot) => setRun(bot.appId, false)}>
              {openBot.kind === 'poster'
                ? <PosterRun token={token} bot={openBot} busy={!!busy} onSavePoster={savePoster} onInstalled={reinstalled} />
                : <BotRun token={token} bot={openBot} onRunChange={setRun} onAddRunnerScopes={addRunnerScopes} busy={!!busy} onTokensChecked={tokensChecked} onReinstalled={reinstalled} />}
            </BotPage>
          )}
          {tab === 'bots' && !editingBot && !openBot && (
              <section className="bm-card" aria-labelledby="bm-bots">
                <h2 id="bm-bots" style={{ marginBottom: 14 }}>Your apps</h2>
                <BotList bots={bots} workspaceOf={wsList.length > 1 ? (bot) => nameOf(botKey(bot)) : null}
                  onOpen={(bot) => openPage(bot.appId)} />
                {!bots.length && (
                  <div className="bm-row" style={{ marginTop: 16 }}>
                    <button type="button" className="bm-btn" onClick={() => goTo('create')}>
                      <Plus width={18} height={18} />Create your first app
                    </button>
                  </div>
                )}
              </section>
          )}
          {tab === 'create' && createStep === 'choose' && (
            <ChoosePage choice={choice} onChoice={setChoice} onContinue={startFrom} />
          )}
          {tab === 'create' && createStep === 'design' && (
            renderDesigner({ design: draft, setDesign: setDraft, base: null, mode: 'new' })
          )}
        </div>
      </div>
      <Toast toast={toast} onClose={dismissToast} onHold={holdToast} />
    </div>
  )
}
