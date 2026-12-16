// Small, self-contained cut-paper landscape for the bottom of the project rail.
function Forest({ start, end, y, slope, seed, color, scale = 1 }: {
  start: number; end: number; y: number; slope: number; seed: number; color: string; scale?: number
}) {
  const trees = []
  for (let x = start; x < end; x += 3.6 * scale) {
    const height = scale * (6 + 16 * Math.abs(Math.sin(x * seed) * Math.sin(x / 17 + 4)))
    const base = y + (x - start) * slope + Math.sin(x * 0.15) * 1.3
    trees.push(<use key={x} href="#pine" transform={`translate(${x} ${base}) scale(${height / 24})`} />)
  }
  return <g fill={color}>{trees}</g>
}

export function Landscape() {
  return <svg className="landscape" viewBox="0 0 248 170" fill="none" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <path id="pine" d="M0 -24 -3 -14 -1.8 -14 -4.4 -8 -2.3 -8 -6 0 6 0 2.3 -8 4.4 -8 1.8 -14 3 -14Z" />
      <path id="bird" d="M0 0q4 -1 7 2 2 -4 7 -5" stroke="#988ec5" strokeWidth="1.3" strokeLinecap="round" />
    </defs>
    <circle cx="167" cy="69" r="25" fill="#ffdab0" />
    <use href="#bird" x="72" y="39" />
    <use href="#bird" transform="translate(95 29) scale(.68)" />
    <use href="#bird" transform="translate(101 48) scale(.52)" />
    <path fill="#ece9fb" d="M0 95 30 70 45 76 69 58 114 87 127 81 156 99 173 87 191 82 233 49 248 62V170H0Z" />
    <path fill="#e2defa" d="M0 82 15 74 31 91 49 98 73 92 99 77 110 79 132 68 169 91 181 90 224 116 248 107V170H0Z" />
    <path fill="#d1caf6" d="M0 54 10 68 23 73 48 92 78 96 109 112 121 109 141 115 172 101 198 81 216 78 248 60V170H0Z" />
    <path fill="#bbb2ed" d="M248 78 219 87 181 109 135 119 82 130 0 121V170H248Z" />
    <path fill="#c1b9f0" d="M0 86 43 98 68 110 101 116 133 123H0Z" />
    <path fill="#eeeafd" d="M0 123H248V170H0Z" />
    <path d="M198 127H91l62 2M117 133l-33 1H66M196 136l-36 -1 13 3M74 142h66l-41 3" fill="#dcd6f8" />
    <Forest start={-3} end={100} y={100} slope={.29} seed={45} color="#a89fe6" scale={.67} />
    <path d="M0 98 101 129H0Z" fill="#a89fe6" />
    <Forest start={163} end={253} y={134} slope={-.34} seed={19} color="#a39ae1" scale={.92} />
    <path d="M248 102 164 131 138 135 248 138Z" fill="#a39ae1" />
    <Forest start={-3} end={89} y={120} slope={.31} seed={3} color="#9487d8" scale={1.22} />
    <path d="M0 115 90 147 128 151 0 158Z" fill="#9487d8" />
    <Forest start={160} end={262} y={162} slope={-.4} seed={30} color="#8274c9" scale={1.4} />
    <path d="M248 120Q192 156 117 158L87 170H248Z" fill="#8274c9" />
    <path d="M0 125Q79 168 182 162L202 170H0Z" fill="#796ac1" />
    <g fill="#796ac1">
      <use href="#pine" transform="translate(12 142) scale(2.4)" />
      <use href="#pine" transform="translate(30 146) scale(1.5)" />
      <use href="#pine" transform="translate(54 153) scale(1.14)" />
    </g>
  </svg>
}
