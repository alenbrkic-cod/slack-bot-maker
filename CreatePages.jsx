import React from 'react'
import { ArrowLeft, ArrowRight, Calendar, NotebookCheck, RobotHead } from '@openai/apps-sdk-ui/components/Icon'
import { PRESETS } from './slack.js'

// The Create new app tab's first page: the ways to start, each of which
// opens the designer.

export const CREATE_CSS = `
  .bm-page-head { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; flex-wrap: wrap; }
  .bm-page-head h2 { flex: 1; margin: 0; font-size: 22px; font-weight: 750; letter-spacing: -0.015em; line-height: 1.25; }
  .bm-choices { max-width: 520px; display: flex; flex-direction: column; gap: 24px; }
  .bm-group { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
  .bm-group legend { font-size: 15px; font-weight: 650; margin: 0 0 12px; padding: 0; }
  .bm-opt { position: relative; display: flex; gap: 16px; align-items: flex-start; padding: 16px 18px; border-radius: 14px;
    border: 1px solid var(--border); background: var(--bg); cursor: pointer; transition: border-color .15s, box-shadow .15s; }
  .bm-opt:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
  .bm-opt:has(input:checked) { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .bm-opt:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
  .bm-opt input { position: absolute; opacity: 0; width: 1px; height: 1px; pointer-events: none; }
  .bm-tile { width: 44px; height: 44px; border-radius: 11px; flex: none; display: grid; place-items: center; }
  .bm-tile.brand { color: #fff; }
  .bm-tile.plain { background: var(--surface-2); color: var(--text); }
  .bm-opt-title { display: block; font-size: 16px; font-weight: 650; line-height: 1.3; }
  .bm-opt-sub { display: block; font-size: 14px; color: var(--muted); line-height: 1.45; margin-top: 3px; }
  .bm-page-foot { display: flex; gap: 10px; justify-content: flex-end; margin-top: 28px; flex-wrap: wrap; }
  .bm-page-foot .bm-btn { min-width: 120px; justify-content: center; }
  .bm-btn.outline { background: none; border: 1px solid var(--border); color: var(--text); }
  .bm-btn.outline:hover:not(:disabled) { background: var(--surface-2); }
  .bm-back { width: 44px; height: 44px; flex: none; margin-left: -10px; border: 0; border-radius: 12px; background: none;
    color: var(--text); cursor: pointer; display: grid; place-items: center; }
  .bm-back:hover { background: var(--surface-2); }
  .bm-back:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .bm-opt { transition: none; } }
`

// The one template: a bot with everything Slack Bridge needs.
const MOBIUS_AGENT = PRESETS[0]

// The designer card's back arrow, at the card's top left.
export function BackButton({ onClick, label = 'Back' }) {
  return (
    <button type="button" className="bm-back" onClick={onClick} aria-label={label} title={label}>
      <ArrowLeft width={22} height={22} />
    </button>
  )
}

function Option({ value, checked, onChange, icon: Icon, tone, color, title, sub }) {
  return (
    <label className="bm-opt">
      <input type="radio" name="bm-start" value={value} checked={checked} onChange={() => onChange(value)} />
      <span className={`bm-tile ${tone}`} style={color ? { background: color } : undefined} aria-hidden="true">
        <Icon width={24} height={24} />
      </span>
      <span><span className="bm-opt-title">{title}</span><span className="bm-opt-sub">{sub}</span></span>
    </label>
  )
}

export function ChoosePage({ choice, onChoice, onContinue }) {
  return (
    <form className="bm-card" aria-labelledby="bm-choose-title" onSubmit={(e) => { e.preventDefault(); onContinue(choice) }}>
      <div className="bm-page-head"><h2 id="bm-choose-title">Create new app</h2></div>
      <div className="bm-choices" role="radiogroup" aria-labelledby="bm-choose-title">
        <fieldset className="bm-group">
          <legend>From a template</legend>
          <Option value={MOBIUS_AGENT.id} checked={choice === MOBIUS_AGENT.id} onChange={onChoice} tone="brand"
            icon={RobotHead} color="#4A154B" title={MOBIUS_AGENT.title} sub={MOBIUS_AGENT.blurb} />
          <Option value="poster" checked={choice === 'poster'} onChange={onChoice} tone="brand"
            icon={Calendar} color="#0F766E" title="Scheduled poster"
            sub="Posts a message to the channels and people you choose, on the days and time you set. It doesn’t listen or reply." />
        </fieldset>
        <fieldset className="bm-group">
          <legend>From scratch</legend>
          <Option value="scratch" checked={choice === 'scratch'} onChange={onChoice} tone="plain"
            icon={NotebookCheck} title="Pick features" sub="A bot that answers: choose what it can do, one ability at a time" />
        </fieldset>
      </div>
      <div className="bm-page-foot">
        <button type="submit" className="bm-btn">Continue<ArrowRight width={18} height={18} /></button>
      </div>
    </form>
  )
}
