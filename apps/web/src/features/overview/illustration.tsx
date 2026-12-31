// The objects share a single print texture, independently positioned for small screens.
export function Flight({ className = 'sh-flight' }: { className?: string }) {
  return (
    <>
      <svg width="0" height="0">
        <defs>
          <filter id="paper-grain" x="-15%" y="-25%" width="130%" height="150%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.78"
              numOctaves="3"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope=".38" />
            </feComponentTransfer>
            <feComposite in2="SourceGraphic" operator="in" />
            <feBlend in2="SourceGraphic" mode="overlay" />
          </filter>
        </defs>
      </svg>
      <svg className={className} viewBox="0 0 320 245" fill="none">
        <defs>
          <linearGradient id="wing" x2=".3" y2="1">
            <stop stopColor="#a0dfff" />
            <stop offset=".56" stopColor="#479aff" />
            <stop offset="1" stopColor="#0055ef" />
          </linearGradient>
        </defs>
        <path
          d="M-12 225C77 245 151 169 111 161C59 151 82 252 198 132"
          stroke="#171717"
          strokeWidth="2.2"
          strokeDasharray="5 8"
          strokeLinecap="round"
        />
        <g filter="url(#paper-grain)">
          <path fill="#0043cb" d="m160 83 26 53 107-115Z" />
          <path fill="#082899" d="m186 136 13-45 94-70Z" />
          <path fill="url(#wing)" d="M98 63 293 21 160 83Z" />
          <path fill="url(#wing)" d="M293 21 244 144 184 94Z" />
          <path fill="#c3e7ff" d="m160 83 133-62-128 67 21 48Z" />
        </g>
      </svg>
    </>
  )
}

export function Illustration() {
  return (
    <div className="sh-art" aria-hidden="true">
      <Flight />
      <svg className="sh-spark" viewBox="0 0 165 165">
        <defs>
          <radialGradient id="spark-color" cx=".85" cy=".07" r="1">
            <stop stopColor="#ffce38" />
            <stop offset=".48" stopColor="#ff841c" />
            <stop offset="1" stopColor="#ff5427" />
          </radialGradient>
        </defs>
        <g filter="url(#paper-grain)" fill="url(#spark-color)">
          <path d="M68 8Q83 5 97 8L94 53 126 20Q140 31 145 40L113 71 157 67Q161 83 156 98L112 94 145 125Q136 139 125 145L94 112 98 157Q82 161 67 157L71 112 40 145Q27 137 20 125L53 94 8 98Q4 83 8 67L53 71 20 40Q29 26 40 20L71 53Z" />
        </g>
      </svg>
      <svg className="sh-orbit" viewBox="0 0 260 204" fill="none">
        <defs>
          <radialGradient id="orb" cx=".28" cy=".18" r=".86">
            <stop stopColor="#a5ffbc" />
            <stop offset=".48" stopColor="#3de494" />
            <stop offset=".84" stopColor="#00b482" />
            <stop offset="1" stopColor="#009882" />
          </radialGradient>
        </defs>
        <g transform="rotate(-27 130 102)" stroke="#141414" strokeWidth="3.3">
          <ellipse cx="130" cy="102" rx="123" ry="32" />
          <circle
            cx="130"
            cy="102"
            r="72"
            stroke="none"
            filter="url(#paper-grain)"
            fill="url(#orb)"
          />
          <path d="M7 102a123 32 0 0 0 246 0" />
          <circle cx="216" cy="125" r="10" fill="#141414" />
        </g>
      </svg>
      <svg className="sh-loop" viewBox="0 0 180 108" fill="none">
        <path
          filter="url(#paper-grain)"
          d="M14 84C16 57 45 5 69 17S24 116 105 39C161-13 94 117 165 55"
          stroke="#ff89c8"
          strokeLinecap="round"
          strokeWidth="21"
        />
      </svg>
      <svg
        className="sh-glint"
        viewBox="0 0 77 77"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="5"
      >
        <path d="M9 40 69 35M37 9 41 68M15 18 61 57M57 15 19 61" />
      </svg>
      <svg
        className="sh-lines"
        viewBox="0 0 70 64"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="5"
      >
        <path d="M7 37Q20 42 22 55M21 11Q37 23 38 42M52 5Q58 18 54 39" />
      </svg>
    </div>
  )
}
