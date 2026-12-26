import { useId } from 'react'

/**
 * Bespoke Chronotheca emblem:
 * Combines a precision chronometer/timeline orbital dial (Chronos)
 * with a sculpted cinema play prism (Theca) in luminous Pastel Rose.
 */
export function ChronothecaLogo({ size = 38, className = '' }) {
  const uid = useId().replace(/:/g, '')
  const bgId = `chrono-bg-${uid}`
  const ringId = `chrono-ring-${uid}`
  const sheenId = `chrono-sheen-${uid}`
  const playId = `chrono-play-${uid}`

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`chronotheca-logo ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fbd0df" />
          <stop offset="48%" stopColor="#e587a4" />
          <stop offset="100%" stopColor="#bd5275" />
        </linearGradient>
        <linearGradient id={sheenId} x1="12" y1="6" x2="48" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={ringId} x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#ffe1eb" stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id={playId} x1="25" y1="20" x2="43" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#ffe9f0" />
        </linearGradient>
      </defs>

      {/* Soft jewel squircle base */}
      <rect x="2" y="2" width="60" height="60" rx="18" fill={`url(#${bgId})`} />
      {/* Subtle top-left glass sheen */}
      <path
        d="M20 3H44C53.39 3 61 10.61 61 20V26C48 31 32 33 14 29C8 27.6 3 24 3 20C3 10.61 10.61 3 20 3Z"
        fill={`url(#${sheenId})`}
      />
      {/* Delicate inner bezel */}
      <rect
        x="3.25"
        y="3.25"
        width="57.5"
        height="57.5"
        rx="16.75"
        stroke="#ffffff"
        strokeOpacity="0.34"
        strokeWidth="1.5"
      />

      {/* Chronometer orbital dial (open C-arc representing Chronotheca) */}
      <path
        d="M46.8 19.2A19.5 19.5 0 1 0 46.8 44.8"
        stroke={`url(#${ringId})`}
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Subtle dashed film-perforation arc on right side */}
      <path
        d="M49.5 24.2A19.5 19.5 0 0 1 49.5 39.8"
        stroke="#ffffff"
        strokeOpacity="0.55"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="1.5 5.2"
      />

      {/* Cardinal time markers (12, 6, 9 o'clock) */}
      <circle cx="32" cy="12.5" r="2.1" fill="#ffffff" />
      <circle cx="32" cy="51.5" r="1.8" fill="#ffe4ee" />
      <circle cx="12.5" cy="32" r="1.8" fill="#ffe4ee" />

      {/* Sculpted cinema play prism */}
      <path
        d="M26.8 22.3C26.8 20.9 28.34 20.04 29.53 20.77L44.2 29.75C45.34 30.45 45.34 32.1 44.2 32.8L29.53 41.78C28.34 42.51 26.8 41.65 26.8 40.25V22.3Z"
        fill={`url(#${playId})`}
      />
      {/* Tiny chronometer hand accent notch inside prism */}
      <path
        d="M31.2 27.6V32.2L34.6 34.1"
        stroke="#d6688a"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
