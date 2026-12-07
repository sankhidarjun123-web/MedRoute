import { useId } from 'react'

/**
 * A small drawing of a hospital, different for every hospital but always the same for
 * the same one. The hospitals in this project are invented, so there are no photographs
 * of them; each gets a skyline drawn from its own id instead.
 */

interface HospitalArtProps {
  id: string
  kind: string
  /** Greyed out, for a hospital that cannot take this patient. */
  muted?: boolean
  className?: string
}

interface Scheme {
  sky: [string, string]
  wall: string
  shade: string
  glass: string
}

const SCHEMES: Record<string, Scheme> = {
  tertiary: { sky: ['#cfe0ff', '#eef4ff'], wall: '#3f6fe8', shade: '#2c55c4', glass: '#dbe7ff' },
  general: { sky: ['#c9f0e4', '#effbf6'], wall: '#1f9e7c', shade: '#167a5f', glass: '#d8f6ec' },
  community: { sky: ['#ffe0d2', '#fff5ef'], wall: '#ef7a50', shade: '#cf5b33', glass: '#ffe9df' },
}

/** A repeatable stream of numbers between 0 and 1, started from a piece of text. */
function numbersFrom(text: string): () => number {
  let state = 2166136261
  for (const char of text) {
    state ^= char.charCodeAt(0)
    state = Math.imul(state, 16777619)
  }
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) % 10_000) / 10_000
  }
}

const WIDTH = 240
const HEIGHT = 84
const GROUND = 72

export function HospitalArt({ id, kind, muted = false, className }: HospitalArtProps) {
  const scheme = SCHEMES[kind] ?? SCHEMES.general
  const next = numbersFrom(id)
  const gradient = useId()

  // The main block, then a wing either side of it.
  const mainWidth = 70 + next() * 34
  const mainHeight = 40 + next() * 18
  const mainX = 70 + next() * 40
  const wings = [
    { x: mainX - (34 + next() * 26), width: 40 + next() * 24, height: 22 + next() * 14 },
    { x: mainX + mainWidth - 6, width: 38 + next() * 30, height: 20 + next() * 18 },
  ]
  const columns = Math.floor(mainWidth / 13)
  const rows = Math.floor((mainHeight - 16) / 10)
  const sunX = 24 + next() * 190

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMid slice"
      className={className}
      style={muted ? { filter: 'grayscale(1) opacity(0.55)' } : undefined}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={scheme.sky[0]} />
          <stop offset="1" stopColor={scheme.sky[1]} />
        </linearGradient>
      </defs>
      <rect width={WIDTH} height={HEIGHT} fill={`url(#${gradient})`} />
      <circle cx={sunX} cy={20} r={9} fill="#ffffff" opacity="0.75" />
      {wings.map((wing, index) => (
        <rect key={index} x={wing.x} y={GROUND - wing.height} width={wing.width} height={wing.height} rx="2" fill={scheme.shade} opacity="0.55" />
      ))}
      <rect x={mainX} y={GROUND - mainHeight} width={mainWidth} height={mainHeight} rx="3" fill={scheme.wall} />
      {Array.from({ length: rows * columns }, (_, index) => {
        const column = index % columns
        const row = Math.floor(index / columns)
        return (
          <rect
            key={index}
            x={mainX + 6 + column * 13}
            y={GROUND - mainHeight + 15 + row * 10}
            width={7}
            height={5}
            rx="1"
            fill={scheme.glass}
            opacity={next() > 0.3 ? 0.95 : 0.45}
          />
        )
      })}
      <rect x={mainX + mainWidth / 2 - 9} y={GROUND - mainHeight - 9} width={18} height={14} rx="3" fill="#ffffff" />
      <path
        d={`M${mainX + mainWidth / 2} ${GROUND - mainHeight - 6}v8M${mainX + mainWidth / 2 - 4} ${GROUND - mainHeight - 2}h8`}
        stroke="#e5383b"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <rect y={GROUND} width={WIDTH} height={HEIGHT - GROUND} fill={scheme.shade} opacity="0.28" />
    </svg>
  )
}
