/** The small HTML markers drawn on the map. */
import L from 'leaflet'

import { acuityStyle } from '@/lib/acuity'
import { clamp } from '@/lib/format'
import { loadStyle } from '@/lib/load'

/** Marker labels are built as HTML strings, so any text placed in them is escaped first. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

const BADGE_SIZE: Record<string, number> = { tertiary: 36, general: 32, community: 28 }
const RING = 4 // width of the gauge that runs round a hospital
const SHADOW = 'filter:drop-shadow(0 3px 6px rgb(18 26 47 / 0.28));'

/** How far below a hospital's centre a label must start to clear its badge. */
export function labelOffset(kind: string): [number, number] {
  const size = BADGE_SIZE[kind] ?? BADGE_SIZE.general
  return [0, size / 2 + 6]
}

export interface HospitalIconOptions {
  kind: string
  load: number
  accepting: boolean
  /** The hospital the selected ambulance is heading to. */
  destination: boolean
  /** The nearest hospital, when it was passed over for a better one. */
  passedOver: boolean
  selected: boolean
}

function outline(options: HospitalIconOptions): string {
  if (options.destination) return 'outline:3px solid var(--route);outline-offset:2px;'
  if (options.passedOver) return 'outline:2px dashed var(--ink-2);outline-offset:3px;'
  if (options.selected) return 'outline:2.5px solid var(--ink);outline-offset:2px;'
  return ''
}

/**
 * A hospital: a round badge with an H, inside a ring that fills up as its emergency
 * department does. The one an ambulance is heading to is filled in and pulses.
 */
export function hospitalIcon(options: HospitalIconOptions): L.DivIcon {
  const size = BADGE_SIZE[options.kind] ?? BADGE_SIZE.general
  const fill = Math.round(clamp(options.load / 1.5, 0.06, 1) * 100)
  const gauge = options.accepting ? loadStyle(options.load).color : 'var(--ink-3)'
  const face = options.destination ? 'var(--sign)' : options.accepting ? 'var(--surface)' : 'var(--surface-3)'
  const letter = options.destination ? '#ffffff' : options.accepting ? 'var(--sign)' : 'var(--ink-3)'
  const pulse = options.destination
    ? `<span style="position:absolute;inset:0;border-radius:50%;background:var(--route);animation:beacon 1.8s ease-out infinite"></span>`
    : ''
  const closed = options.accepting
    ? ''
    : `<span style="position:absolute;inset:${RING}px;border-radius:50%;background:linear-gradient(135deg,transparent 45%,var(--danger) 45% 55%,transparent 55%)"></span>`
  const html = `<div style="position:relative;width:${size}px;height:${size}px;${SHADOW}">
      ${pulse}
      <div data-load="${fill}" style="position:absolute;inset:0;border-radius:50%;padding:${RING}px;background:conic-gradient(${gauge} ${fill}%, var(--line) 0);${outline(options)}">
        <div style="width:100%;height:100%;border-radius:50%;background:${face};display:grid;place-items:center;font-weight:900;font-size:${Math.round(size * 0.42)}px;line-height:1;color:${letter}">H</div>
      </div>
      ${closed}
    </div>`
  return L.divIcon({
    className: 'bare',
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    tooltipAnchor: [0, -size / 2 - 4],
  })
}

const AMBULANCE_GLYPH = `<svg viewBox="0 0 24 24" width="62%" height="62%" aria-hidden="true">
    <path d="M2.5 7.5h11v9h-11z" fill="#fff"/>
    <path d="M13.5 10h4l3.5 3.2v3.3h-7.5z" fill="#fff"/>
    <path d="M8 9.6v4.2M5.9 11.7h4.2" stroke="var(--route)" stroke-width="1.7" stroke-linecap="round"/>
    <circle cx="7" cy="17" r="2.1" fill="#fff" stroke="var(--route)" stroke-width="1.4"/>
    <circle cx="17" cy="17" r="2.1" fill="#fff" stroke="var(--route)" stroke-width="1.4"/>
  </svg>`

/** An ambulance carrying one of our patients: a bright beacon with the case number above it. */
export function ambulanceIcon(caseId: string, acuity: number, selected: boolean, heading = 0): L.DivIcon {
  const size = selected ? 32 : 26
  const tag = acuityStyle(acuity)
  return L.divIcon({
    className: 'bare glide',
    html: `<div style="position:relative;width:${size}px;height:${size}px">
        <span style="position:absolute;inset:0;border-radius:50%;background:var(--route);animation:beacon 1.6s ease-out infinite"></span>
        <span style="position:absolute;inset:0;border-radius:50%;background:var(--route);border:2.5px solid #ffffff;display:grid;place-items:center;box-shadow:0 3px 10px rgb(18 26 47 / 0.35)"><span style="display:grid;place-items:center;transform:rotate(${heading}deg)">${AMBULANCE_GLYPH}</span></span>
        <span style="position:absolute;left:50%;bottom:${size + 5}px;transform:translateX(-50%);white-space:nowrap;display:flex;align-items:stretch;border-radius:7px;overflow:hidden;font-size:11.5px;font-weight:800;line-height:1;box-shadow:0 3px 10px rgb(18 26 47 / 0.3)">
          <span style="padding:4px 5px;background:${tag.color};color:${tag.ink}">${Math.round(acuity)}</span>
          <span style="padding:4px 7px;background:#121a2f;color:#fff">${escapeHtml(caseId)}</span>
        </span>
      </div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

/** The imaginary ambulance of the nearest-hospital rule: a hollow, faded twin. */
export function ghostIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bare glide',
    html: `<div style="position:relative;width:16px;height:16px">
        <span style="position:absolute;inset:0;border-radius:50%;background:var(--surface);border:3px dashed var(--ink-2);opacity:.9"></span>
        <span style="position:absolute;left:50%;top:22px;transform:translateX(-50%);white-space:nowrap;border-radius:6px;padding:3px 6px;font-size:10.5px;font-weight:700;line-height:1;background:var(--surface);color:var(--ink-2);border:1px solid var(--line)">Nearest rule</span>
      </div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  })
}

/** Where a new emergency will be placed. */
export function pinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bare',
    html: `<div style="position:relative;width:30px;height:38px;filter:drop-shadow(0 4px 6px rgb(0 0 0 / 0.35))">
        <svg viewBox="0 0 30 38" width="30" height="38" aria-hidden="true">
          <path d="M15 37C15 37 28 23.5 28 14A13 13 0 1 0 2 14C2 23.5 15 37 15 37Z" fill="var(--danger)" stroke="#fff" stroke-width="2"/>
          <path d="M15 8v12M9 14h12" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
        </svg>
      </div>`,
    iconSize: [30, 38],
    iconAnchor: [15, 37],
  })
}

/** Where the patient was picked up. */
export function originIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bare',
    html: `<div style="position:relative;width:16px;height:16px">
        <span style="position:absolute;inset:-6px;border-radius:50%;background:var(--sign);opacity:.18"></span>
        <span style="position:absolute;inset:0;border-radius:50%;background:var(--sign);border:3px solid #ffffff;box-shadow:0 1px 5px rgb(18 26 47 / 0.4)"></span>
      </div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  })
}

/** A traffic jam: a warning badge at the middle of the slow area. */
export function jamIcon(): L.DivIcon {
  return L.divIcon({
    className: 'bare',
    html: `<div style="display:flex;align-items:center;gap:5px;white-space:nowrap;transform:translate(-50%,-50%);width:max-content;border-radius:999px;padding:4px 9px 4px 5px;font-size:11px;font-weight:800;line-height:1;background:var(--danger);color:#fff;box-shadow:0 3px 10px rgb(18 26 47 / 0.3)">
        <span style="display:grid;place-items:center;width:15px;height:15px;border-radius:50%;background:#fff;color:var(--danger);font-size:11px">!</span>Traffic jam
      </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  })
}
