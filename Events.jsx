import React from 'react'
import { EVENTS, USER_EVENTS, abilityEvents } from './slack.js'

// The designer's event pickers: bot events (sent to the bot) and workspace
// events (Slack's "events on behalf of users", sent for the person who
// installs the bot). Picking an event adds the permission it needs.

export const EVENTS_CSS = `
  .bm-events { border: 1px solid var(--border); border-radius: 14px; background: var(--bg); margin-bottom: 12px; }
  .bm-events > summary { min-height: 52px; padding: 10px 14px; cursor: pointer; list-style: none; display: flex;
    align-items: center; gap: 10px; font-size: 14px; font-weight: 650; border-radius: 14px; }
  .bm-events > summary::-webkit-details-marker { display: none; }
  .bm-events > summary::after { content: ''; margin-left: auto; width: 8px; height: 8px; flex: none;
    border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); transition: transform .15s; }
  .bm-events[open] > summary::after { transform: rotate(-135deg); }
  .bm-events > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-events-count { font-size: 12px; font-weight: 700; min-width: 20px; padding: 1px 7px; border-radius: 99px; text-align: center;
    background: var(--surface-2); color: var(--muted); }
  .bm-events-count.on { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-text); }
  .bm-events-sub { font-size: 12.5px; color: var(--muted); line-height: 1.45; margin: 0; padding: 0 14px 10px; }
  .bm-events .bm-toggle { border-top: 1px solid var(--border); }
  .bm-events .bm-toggle:last-child { border-radius: 0 0 14px 14px; }
  .bm-toggle.locked { cursor: default; }
  .bm-event-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--muted); }
  @media (prefers-reduced-motion: reduce) { .bm-events > summary::after { transition: none; } }
`

function EventList({ title, sub, events, picked, locked = {}, onToggle }) {
  const count = picked.length + Object.keys(locked).length
  return (
    <details className="bm-events">
      <summary>{title}<span className={`bm-events-count${count ? ' on' : ''}`} aria-label={`${count} picked`}>{count}</span></summary>
      <p className="bm-events-sub">{sub}</p>
      {events.map((e) => {
        const from = locked[e.id]
        return (
          <label key={e.id} className={`bm-toggle${from ? ' locked' : ''}`}>
            <input type="checkbox" checked={!!from || picked.includes(e.id)} disabled={!!from}
              onChange={() => onToggle(e.id)} />
            <span>
              <span className="bm-toggle-title">{e.title}</span>
              <span className="bm-toggle-why">
                <span className="bm-event-id">{e.id}</span>
                {from ? ` · comes with “${from.title}”` : e.scopes.length ? ` · needs ${e.scopes.join(', ')}` : ''}
              </span>
            </span>
          </label>
        )
      })}
    </details>
  )
}

export function EventPickers({ design, setDesign }) {
  const toggle = (field) => (id) => setDesign((d) => {
    const list = d[field] || []
    return { ...d, [field]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] }
  })
  return (
    <div className="bm-field">
      <span className="bm-label">Events</span>
      <EventList title="Bot events" events={EVENTS}
        sub="Slack sends these to the bot. Events that come with an ability above are already on."
        picked={(design.botEvents || []).filter((id) => !abilityEvents(design)[id])}
        locked={abilityEvents(design)} onToggle={toggle('botEvents')} />
      <EventList title="Workspace events" events={USER_EVENTS}
        sub="Sent on behalf of the person who installs the bot, so it sees what they can see. Slack asks that person to approve them."
        picked={design.userEvents || []} onToggle={toggle('userEvents')} />
    </div>
  )
}
