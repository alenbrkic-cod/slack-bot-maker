import React, { useState } from 'react'
import { EditPencil, ExternalLink, Stop, Trash } from '@openai/apps-sdk-ui/components/Icon'
import { slackLinks, designFromManifest } from './slack.js'
import { BackButton } from './CreatePages.jsx'

export const BOTS_CSS = `
  .bm-bot-list { display: flex; flex-direction: column; gap: 8px; }
  .bm-bot-row { width: 100%; display: flex; gap: 12px; align-items: center; text-align: left; padding: 14px 20px;
    min-height: 72px; border-radius: 14px; border: 1px solid var(--border); background: var(--bg); color: var(--text);
    font: inherit; cursor: pointer; transition: background .15s, border-color .15s; }
  @media (hover: hover) { .bm-bot-row:hover { background: var(--surface-2); border-color: color-mix(in srgb, var(--accent) 35%, var(--border)); } }
  .bm-bot-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .bm-bot-row { transition: none; } }
  .bm-bot-head { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .bm-bot-head > div { flex: 1; min-width: 0; }
  .bm-bot-back { margin: -8px 0 8px; }
  .bm-bot-name { font-size: 15px; font-weight: 650; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .bm-bot-page-name { font-size: 22px; font-weight: 750; letter-spacing: -0.015em; margin: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .bm-bot-meta { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
  .bm-bot-section { margin-top: 20px; }
  .bm-bot-section h3 { font-size: 13px; font-weight: 650; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin: 0 0 10px; }
  .bm-details { margin: 0; border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
  .bm-detail { display: grid; grid-template-columns: 130px 1fr; gap: 12px; padding: 11px 14px; font-size: 14px; }
  .bm-detail + .bm-detail { border-top: 1px solid var(--border); }
  .bm-detail dt { color: var(--muted); }
  .bm-detail dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  @media (max-width: 480px) { .bm-detail { grid-template-columns: 1fr; gap: 2px; } }
  .bm-detail-scopes { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .bm-detail-code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    padding: 2px 7px; border-radius: 6px; background: var(--surface-2); color: var(--text); }
  .bm-bot-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .bm-ready { font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 99px;
    color: var(--green-text); background: color-mix(in srgb, var(--green) 14%, transparent); }
  .bm-todo { font-size: 12px; font-weight: 600; padding: 3px 9px; border-radius: 99px;
    color: var(--warning-text); background: color-mix(in srgb, var(--warning) 14%, transparent); }
`

function when(ms) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(ms))
}

export function Avatar({ name, color, size = 40 }) {
  const letters = (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
  return (
    <span className="bm-avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.38 }}
      aria-hidden="true">{letters}</span>
  )
}

function StatusPill({ bot }) {
  if (bot.kind === 'poster') {
    if (!bot.checks?.installed || !bot.poster?.targets?.length) return <span className="bm-todo">Needs setup</span>
    return bot.poster.enabled ? <span className="bm-ready">Scheduled</span> : <span className="bm-todo">Paused</span>
  }
  if (bot.run) return <span className="bm-ready">Running</span>
  if (bot.checks?.installed && bot.checks?.appToken) return <span className="bm-ready">Ready to run</span>
  return <span className="bm-todo">Needs setup</span>
}

// Everything about a bot beyond its name and status lives on its page.
function BotDetails({ bot, workspaceOf }) {
  const scopes = bot.manifest?.oauth_config?.scopes?.bot || []
  const socket = bot.manifest?.settings?.socket_mode_enabled
  const rows = [
    workspaceOf && ['Workspace', workspaceOf(bot)],
    ['App ID', <code className="bm-detail-code">{bot.appId}</code>],
    ['Connection', bot.kind === 'poster' ? 'None needed: it only posts' : socket ? 'Socket Mode' : 'Event URL (no Socket Mode)'],
    ['Permissions', scopes.length ? (
      <>
        {scopes.length}
        <span className="bm-detail-scopes">
          {scopes.map((s) => <code key={s} className="bm-detail-code">{s}</code>)}
        </span>
      </>
    ) : 'None'],
    bot.createdAt && ['Created', when(bot.createdAt)],
  ].filter(Boolean)
  return (
    <div className="bm-bot-section">
      <h3>Details</h3>
      <dl className="bm-details">
        {rows.map(([label, value]) => (
          <div className="bm-detail" key={label}><dt>{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
    </div>
  )
}

// The list is only for finding a bot: everything you can do with one lives on its page.
export function BotList({ bots, workspaceOf, onOpen }) {
  if (!bots.length) {
    return <p className="bm-empty">Bots and posters you create here appear in this list.</p>
  }
  return (
    <div className="bm-bot-list">
      {bots.map((bot) => {
        const design = designFromManifest(bot.manifest)
        return (
          <button type="button" className="bm-bot-row" key={bot.appId} onClick={() => onOpen(bot)}>
            <Avatar name={design.name} color={design.color} size={44} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="bm-bot-name">{design.name}<StatusPill bot={bot} /></span>
              {workspaceOf && <span className="bm-bot-meta" style={{ display: 'block' }}>{workspaceOf(bot)}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}

// One bot's page: its setup and run steps, then the things you can change.
export function BotPage({ bot, busyId, workspaceOf, onBack, onEdit, onDelete, onStop, children }) {
  const [confirming, setConfirming] = useState(false)
  const design = designFromManifest(bot.manifest)
  const links = slackLinks(bot.appId)
  return (
    <section className="bm-card" aria-labelledby="bm-bot-title">
      <div className="bm-bot-back"><BackButton onClick={onBack} label="Back to your apps" /></div>
      <div className="bm-bot-head" style={{ marginBottom: 20 }}>
        <Avatar name={design.name} color={design.color} size={44} />
        <div>
          <h2 className="bm-bot-page-name" id="bm-bot-title">{design.name}<StatusPill bot={bot} /></h2>
        </div>
        {bot.run && (
          <button type="button" className="bm-btn small outline" onClick={() => onStop(bot)}
            aria-label={`Stop ${design.name}`}><Stop width={16} height={16} />Stop</button>
        )}
      </div>
      {children}
      <BotDetails bot={bot} workspaceOf={workspaceOf} />
      <div className="bm-bot-section">
        <h3>Manage</h3>
        <div className="bm-bot-actions">
          <button type="button" className="bm-btn quiet" onClick={() => onEdit(bot)} disabled={!!busyId}>
            <EditPencil width={16} height={16} />Edit
          </button>
          <a className="bm-btn quiet" href={links.settings} target="_blank" rel="noreferrer">
            <ExternalLink width={16} height={16} />Slack settings
          </a>
          {confirming ? (
            <>
              <button type="button" className="bm-btn danger" disabled={!!busyId}
                onClick={() => { setConfirming(false); onDelete(bot) }}>
                {busyId === bot.appId ? 'Deleting…' : 'Delete from Slack'}
              </button>
              <button type="button" className="bm-btn quiet" onClick={() => setConfirming(false)}>Keep</button>
            </>
          ) : (
            <button type="button" className="bm-btn quiet" onClick={() => setConfirming(true)} disabled={!!busyId}>
              <Trash width={16} height={16} />Delete
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
