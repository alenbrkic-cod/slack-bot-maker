import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Key, Reload } from '@openai/apps-sdk-ui/components/Icon'
import {
  CONFIG_TOKEN_PAGE, FIRST_KEY, SlackProblem, askForKey, buildManifest, emptyDesign, nextKeyName,
  validateManifest, whichWorkspace,
} from './slack.js'

// Connected Slack workspaces: one configuration token each, kept in the
// owner's key vault under its own key name. The list (names only, never a
// token) is saved in app storage; each token's state is checked live.

const WS_KEY = 'workspaces.json'
const SAMPLE_MANIFEST = buildManifest({ ...emptyDesign(), name: 'Connection check' })
export const CONNECT_NEW = '__connect__'

export const WORKSPACES_CSS = `
  .bm-select { min-height: 44px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg);
    color: var(--text); font: inherit; font-size: 16px; padding: 8px 12px; width: 100%; }
  .bm-select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-ws-note { font-size: 12.5px; line-height: 1.45; margin: 0; color: var(--muted); }
  .bm-ws-note.warn { color: var(--warning-text); }
  .bm-ws-connect { border: 1px dashed var(--border); border-radius: 14px; padding: 14px 16px; margin: -4px 0 16px;
    display: flex; flex-direction: column; gap: 12px; background: color-mix(in srgb, var(--surface-2) 50%, transparent); }
  .bm-ws-connect .bm-steps { margin: 0; }
  .bm-ws-connect .bm-field { margin: 0; }
  .bm-link-btn { border: 0; background: none; padding: 0 2px; font: inherit; font-weight: 600; color: var(--accent-text);
    cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
  .bm-link-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
`

// A workspace's name as the owner sees it.
export function workspaceName(ws, list) {
  if (!ws) return 'Unknown workspace'
  if (ws.name) return ws.name
  if (ws.url) return ws.url.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return `Workspace ${list.indexOf(ws) + 1}`
}

// The plain state of one workspace: 'ok' | 'checking' | 'expired' | 'waiting' | 'off'.
export function workspaceHealth(state) {
  if (!state || state.vault === 'unknown') return 'checking'
  if (state.vault === 'pending') return 'waiting'
  if (state.vault !== 'granted') return 'off'
  if (state.token === false) return 'expired'
  return state.token ? 'ok' : 'checking'
}

const HEALTH_NOTE = {
  checking: 'Checking…',
  waiting: 'Waiting for your approval',
  off: 'Not connected',
  expired: 'Token expired',
  ok: '',
}

export function useWorkspaces(token, onNotice) {
  const store = window.mobius?.storage
  const [list, setList] = useState(null) // null until loaded
  const [states, setStates] = useState({}) // key -> { vault, token }
  const listRef = useRef(null)
  listRef.current = list

  const setState = useCallback((key, patch) => {
    setStates((s) => ({ ...s, [key]: { vault: 'unknown', token: null, ...s[key], ...patch } }))
  }, [])

  const saveList = useCallback(async (next) => {
    setList(next)
    try { await store.set(WS_KEY, next) } catch {
      onNotice({ kind: 'warn', message: 'Couldn’t save your workspace list. It’s kept for now and will save on the next change.' })
    }
  }, [store, onNotice])

  // Learns the workspace's real name from Slack when Slack allows it. A
  // second token for a workspace that is already connected is dropped.
  // Answers 'ok', 'vault' (this key isn't allowed to ask yet), 'slack'
  // (Slack wouldn't say) or 'twin'.
  const identify = useCallback(async (key) => {
    let found
    try { found = await whichWorkspace(token, key) } catch (err) {
      return err instanceof SlackProblem && err.kind === 'vault' ? 'vault' : 'slack'
    }
    const current = listRef.current || []
    const twin = found.teamId && current.find((w) => w.key !== key && w.teamId === found.teamId)
    if (twin) {
      await saveList(current.filter((w) => w.key !== key))
      onNotice({ kind: 'warn', message: `That token is for ${found.name || 'a workspace'}, which is already connected as ${workspaceName(twin, current)}. Nothing was added.` })
      return 'twin'
    }
    await saveList(current.map((w) => (w.key === key
      ? { ...w, name: found.name || w.name, teamId: found.teamId, url: found.url } : w)))
    return 'ok'
  }, [token, saveList, onNotice])

  // Looks without asking: a borrow the vault refuses asks nobody.
  const probe = useCallback(async (key) => {
    try {
      await validateManifest(token, key, SAMPLE_MANIFEST)
      setState(key, { vault: 'granted', token: true })
    } catch (err) {
      const kind = err instanceof SlackProblem ? err.kind : 'network'
      if (kind === 'vault') { setState(key, { vault: 'none' }); return }
      setState(key, { vault: 'granted', token: kind === 'token' ? false : null })
      if (kind === 'token') return
    }
    const ws = (listRef.current || []).find((w) => w.key === key)
    if (ws && !ws.teamId) identify(key)
  }, [token, setState, identify])

  useEffect(() => {
    let live = true
    store.get(WS_KEY).then((saved) => {
      if (!live) return
      const start = Array.isArray(saved) && saved.length ? saved : [{ key: FIRST_KEY, name: '' }]
      setList(start)
      listRef.current = start
      start.forEach((w) => probe(w.key))
    }).catch(() => {
      if (!live) return
      const start = [{ key: FIRST_KEY, name: '' }]
      setList(start); listRef.current = start; probe(FIRST_KEY)
    })
    return () => { live = false }
  }, [store, probe])

  // Asks the owner, through Möbius's own dialog, to let this app use a key.
  const ask = useCallback(async (key) => {
    try {
      const answer = await askForKey(token, key)
      setState(key, { vault: answer.status })
      if (answer.status === 'granted') probe(key)
      if (answer.status === 'denied') {
        onNotice({ kind: 'warn', message: 'You turned this down earlier. To allow it now, open Settings › Keys.' })
      }
      return answer.status
    } catch {
      onNotice({ kind: 'network', message: 'Möbius couldn’t reach your key vault.' })
      return 'unknown'
    }
  }, [token, setState, probe, onNotice])

  // While Möbius is asking the owner about a key, check back now and then.
  const pending = Object.entries(states).filter(([, s]) => s.vault === 'pending').map(([k]) => k)
  const pendingKey = pending.join(',')
  useEffect(() => {
    if (!pendingKey) return undefined
    const timer = setInterval(() => {
      if (window.mobius?.visible === false) return
      pendingKey.split(',').forEach((key) => {
        askForKey(token, key).then((answer) => {
          if (answer.status === 'pending') return
          setState(key, { vault: answer.status })
          if (answer.status === 'granted') probe(key)
        }).catch(() => {})
      })
    }, 4000)
    return () => clearInterval(timer)
  }, [pendingKey, token, setState, probe])

  // Gets a connected workspace's name from Slack. A token approved before
  // this app asked Slack for names needs the owner's OK for that one call
  // first; Möbius shows that dialog over the app.
  const fetchName = useCallback(async (key) => {
    setState(key, { lookup: 'busy' })
    let result = await identify(key)
    if (result === 'vault') {
      try {
        const answer = await askForKey(token, key)
        if (answer.sites_request === 'pending') { setState(key, { lookup: 'asking' }); return }
        if (answer.sites_request === 'denied') { setState(key, { lookup: 'declined' }); return }
        result = await identify(key)
      } catch { result = 'slack' }
    }
    setState(key, { lookup: result === 'ok' || result === 'twin' ? null : result === 'vault' ? 'declined' : 'unavailable' })
  }, [token, identify, setState])

  // While the owner is being asked about the name lookup, check back.
  const asking = Object.entries(states).filter(([, s]) => s.lookup === 'asking').map(([k]) => k).join(',')
  useEffect(() => {
    if (!asking) return undefined
    const timer = setInterval(() => {
      if (window.mobius?.visible === false) return
      asking.split(',').forEach((key) => {
        askForKey(token, key).then((answer) => {
          if (answer.sites_request === 'pending') return
          if (answer.sites_request === 'denied') { setState(key, { lookup: 'declined' }); return }
          fetchName(key)
        }).catch(() => {})
      })
    }, 4000)
    return () => clearInterval(timer)
  }, [asking, token, setState, fetchName])

  // Adds a workspace under a fresh key name and asks the owner for its token.
  const connectNew = useCallback(async () => {
    const current = listRef.current || []
    const key = nextKeyName(current)
    await saveList([...current, { key, name: '' }])
    await ask(key)
    return key
  }, [saveList, ask])

  const remove = useCallback(async (key) => {
    await saveList((listRef.current || []).filter((w) => w.key !== key))
  }, [saveList])

  const markToken = useCallback((key, ok) => setState(key, { token: ok }), [setState])
  const markOff = useCallback((key) => setState(key, { vault: 'none' }), [setState])

  return { list: list || [], loaded: list !== null, states, ask, connectNew, remove, fetchName, markToken, markOff }
}

// The new-bot page's Workspace field, with Connect another workspace at the
// end of the list.
export function WorkspacePicker({ workspaces, value, onChange, usedKeys = [] }) {
  const { list, states, ask, connectNew, remove, fetchName } = workspaces
  const [connecting, setConnecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const chosen = list.find((w) => w.key === value)
  const health = workspaceHealth(states[value])
  const lookup = states[value]?.lookup
  const showConnect = connecting || !list.length

  async function onSelect(event) {
    if (event.target.value === CONNECT_NEW) { setConnecting(true); return }
    setConnecting(false)
    onChange(event.target.value)
  }

  async function connect() {
    setBusy(true)
    const key = await connectNew()
    setBusy(false); setConnecting(false)
    onChange(key)
  }

  return (
    <>
      <div className="bm-field">
        <label className="bm-label" htmlFor="bm-ws">Workspace<span className="bm-req" aria-hidden="true"> *</span></label>
        <select id="bm-ws" className="bm-select" value={showConnect ? CONNECT_NEW : value || ''} onChange={onSelect}
          required aria-required="true" aria-describedby="bm-ws-note">
          {list.map((w) => {
            const note = HEALTH_NOTE[workspaceHealth(states[w.key])]
            return <option key={w.key} value={w.key}>{workspaceName(w, list)}{note ? ` (${note.toLowerCase()})` : ''}</option>
          })}
          <option value={CONNECT_NEW}>Connect another workspace…</option>
        </select>
        {!showConnect && chosen && (
          <p id="bm-ws-note" className={`bm-ws-note${health === 'ok' || health === 'checking' ? '' : ' warn'}`}>
            {health === 'ok' && (
              <>The bot is created in this workspace.
                {!chosen.teamId && !lookup && (
                  <>{' '}<button type="button" className="bm-link-btn" onClick={() => fetchName(chosen.key)}>Get name from Slack</button></>
                )}
                {lookup === 'busy' && ' Asking Slack for its name…'}
                {lookup === 'asking' && ' Allow it in the Möbius dialog to fetch the name.'}
                {lookup === 'declined' && ' Not allowed, so its name can’t be fetched.'}
                {lookup === 'unavailable' && ' Slack didn’t share its name.'}</>
            )}
            {health === 'checking' && 'Checking this workspace’s token…'}
            {health === 'waiting' && 'Möbius is asking you to allow this workspace’s token.'}
            {health === 'expired' && <>This workspace’s token has expired. Paste a fresh one into <span className="bm-code">{chosen.key}</span> in Settings › Keys.</>}
            {health === 'off' && (
              <>Not connected yet.{' '}
                <button type="button" className="bm-btn quiet" style={{ minHeight: 36, marginLeft: 4 }} onClick={() => ask(chosen.key)}>
                  <Key width={16} height={16} />Connect
                </button>
                {list.length > 1 && !usedKeys.includes(chosen.key) && (
                  <button type="button" className="bm-btn outline" style={{ minHeight: 36, marginLeft: 8 }} onClick={() => remove(chosen.key)}>
                    Remove from list
                  </button>
                )}</>
            )}
          </p>
        )}
      </div>
      {showConnect && (
        <div className="bm-ws-connect" role="group" aria-labelledby="bm-ws-connect-title">
          <span className="bm-label" id="bm-ws-connect-title" style={{ color: 'var(--text)' }}>Connect another workspace</span>
          <ol className="bm-steps">
            <li>On <a href={CONFIG_TOKEN_PAGE} target="_blank" rel="noreferrer" style={{ color: 'var(--accent-text)' }}>Slack’s apps page</a>, under <b>Your App Configuration Tokens</b>, press <b>Generate Token</b> and pick the workspace.</li>
            <li>Press <b>Connect workspace</b>. Möbius asks you to allow it, and that’s where you paste the token (<span className="bm-code">xoxe.xoxp-…</span>).</li>
          </ol>
          <p className="bm-ws-note">Its name comes from Slack once it’s connected.</p>
          <div className="bm-row">
            <button type="button" className="bm-btn" onClick={connect} disabled={busy}>
              {busy ? <Reload width={18} height={18} className="bm-spin" /> : <Key width={18} height={18} />}
              {busy ? 'Connecting…' : 'Connect workspace'}
            </button>
            {list.length > 0 && (
              <button type="button" className="bm-btn outline" onClick={() => setConnecting(false)}>Cancel</button>
            )}
          </div>
        </div>
      )}
    </>
  )
}
