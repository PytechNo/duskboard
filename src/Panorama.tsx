import { useLayoutEffect, useRef, type CSSProperties } from 'react'

// Anchor the ridgelines to the bottom of the headline area, so the valley
// still frames the board when the headline wraps on smaller screens.
type Point = [number, number]

function drawHills(canvas: HTMLCanvasElement, layer: number, width: number, height: number) {
  const ctx = canvas.getContext('2d')!
  const ratio = Math.min(window.devicePixelRatio || 1, 2)
  const extra = 390
  canvas.width = Math.ceil(width * ratio)
  canvas.height = Math.ceil((height + extra) * ratio)
  ctx.scale(ratio, ratio)
  const scale = Math.min(1.25, width / 1250)
  let seed = 63 + 17 * layer
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }

  function pine(x: number, y: number, size: number) {
    ctx.beginPath()
    const lean = (random() - .5) * size * .08
    ctx.moveTo(x + lean, y - size)
    for (const side of [-1, 1]) {
      ctx.moveTo(x + lean, y - size)
      const breadth = .12 + random() * .087
      for (let t = .05; t < .96; t += .018 + random() * .055) {
        const radius = side * size * breadth * (.065 + t) * (.5 + random() * .75)
        const bx = x + lean * (1 - t)
        const by = y - size * (1 - t)
        ctx.lineTo(bx + radius * .42, by - size * .032)
        ctx.lineTo(bx + radius * .82, by + size * .018)
        ctx.lineTo(bx + radius, by + size * .026)
        ctx.lineTo(bx + radius * .76, by + size * .021)
        ctx.lineTo(bx + radius * .92, by + size * .041)
      }
      ctx.lineTo(x, y - size * .1)
      ctx.closePath()
    }
    ctx.rect(x - size * .012, y - size * .24, size * .024, size * .25)
    ctx.fill()
  }

  function ridge(shape: Point[], high: string, low: string, rough: number, trees = 0) {
    const outline: Point[] = []
    const bisect = (x: number, y: number, end: number, bottom: number, amplitude: number) => {
      if (end - x < 1.9) { outline.push([x, y]); return }
      const mid = (x + end) / 2
      const level = (y + bottom) / 2 + (random() - .5) * amplitude
      bisect(x, y, mid, level, amplitude * .55)
      bisect(mid, level, end, bottom, amplitude * .55)
    }
    for (let i = 1; i < shape.length; i++) {
      const [x, y] = shape[i - 1], [end, bottom] = shape[i]
      bisect(x * width, y * height, end * width, bottom * height, rough * Math.sqrt(width * (end - x)))
    }
    const fill = ctx.createLinearGradient(0, height * (Math.min(...shape.map(p => p[1])) - .07), 0,
      height * Math.max(...shape.map(p => p[1])) + 45)
    fill.addColorStop(0, high)
    fill.addColorStop(1, low)
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.moveTo(-1, height + extra)
    for (const [x, y] of outline) ctx.lineTo(x, y)
    ctx.lineTo(width + 2, height + extra)
    ctx.fill()
    if (trees) {
      // Successively finer branches disappear into the more distant silhouettes.
      for (let i = 0; i < outline.length; i++) {
        const [x, y] = outline[i]
        const depth = Math.min(1, Math.abs(x / width - .5) * 3.5)
        const size = trees * (.26 + .74 * scale) * (.14 + .95 * random() ** 2) * depth
        if (size > 1) pine(x, y + size * .12 + 1, size)
        i += Math.floor(size * .07)
      }
    }
  }

  if (layer === 0) {
    ridge([[-.01,.74],[.08,.66],[.135,.745],[.19,.71],[.22,.75],[.28,.84],[.32,.82],[.48,.97],[.63,.89],
      [.71,.81],[.74,.83],[.79,.78],[.81,.8],[.865,.75],[.9,.77],[.975,.66],[1.01,.69]],
      '#eba8ae','#ffdac0',2.1)
    ridge([[-.01,.68],[.05,.74],[.08,.735],[.13,.8],[.19,.83],[.22,.79],[.245,.81],[.3,.87],[.36,.89],[.45,.96],
      [.59,.98],[.69,.88],[.715,.89],[.775,.83],[.805,.85],[.85,.79],[.89,.74],[.94,.78],[1.01,.7]],
      '#c99dce','#ffd0bb',2.25)
    ridge([[-.01,.65],[.03,.7],[.095,.77],[.115,.815],[.21,.87],[.24,.89],[.27,.86],[.36,.955],
      [.56,1.02],[.7,.94],[.74,.9],[.77,.91],[.81,.895],[.885,.82],[.928,.75],[.96,.76],[1.01,.71]],
      '#ae8ece','#f6b9bc',1.8)
    const haze = ctx.createRadialGradient(.81 * width,.81 * height,0,.81 * width,.81 * height, width * .22)
    haze.addColorStop(0, '#ffbd7bc9')
    haze.addColorStop(1, '#ffb57900')
    ctx.fillStyle = haze
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillRect(0,0,width,height)
  } else if (layer === 1) {
    ridge([[-.01,.78],[.06,.81],[.124,.885],[.154,.86],[.205,.93],[.24,.945],[.33,1.02],
      [.58,1.07],[.74,1.01],[.79,.966],[.82,.91],[.86,.89],[.95,.80],[1.01,.73]],'#9278c6','#d4a1c8',1.45,7)
    ridge([[-.01,.77],[.024,.82],[.069,.89],[.09,.90],[.12,.965],[.17,.97],[.26,1.025],[.5,1.1],
      [.73,1.04],[.8,.975],[.848,.957],[.915,.875],[.955,.865],[1.01,.8]],'#7b65ba','#b894cf',1.5,14)
    ridge([[-.01,.88],[.065,.964],[.11,.978],[.155,1.045],[.24,1.11],[.56,1.14],
      [.76,1.11],[.86,1.04],[.93,.945],[1.01,.875]],'#6150a7','#9f84cd',1.1,31)
  } else {
    ridge([[-.01,.959],[.057,1.05],[.1,1.086],[.21,1.18],[.48,1.3],[.75,1.215],[.943,1.022],[1.01,.966]],
      '#493c89','#7865b8',1.2,58)
    ridge([[-.01,1.032],[.04,1.1],[.09,1.165],[.23,1.225],[.46,1.36],[.86,1.23],[.965,1.085],[1.01,1.04]],
      '#332968','#594a98',1.1,84)
    for (const [x,y,size] of [[.008,1.09,198],[.035,1.14,142],[.068,1.17,114],[.97,1.13,156],[.99,1.11,182]]) {
      pine(width * x, height * y, size * (.28 + .72 * scale))
    }
    ridge([[-.01,1.15],[.09,1.24],[.35,1.34],[.8,1.36],[.95,1.22],[1.01,1.18]],
      '#251f51','#342961',.95,122)
  }
}

// Each bank is its own <svg>, so the browser draws it once and slides it as a layer. Moving groups inside one SVG
// repainted the whole sky on every frame.
function Clouds() {
  return <div className="clouds">
    <svg className="cloud-bank" viewBox="0 0 1440 540" preserveAspectRatio="none">
      <defs>
        <linearGradient id="cloud-light" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#fff" stopOpacity=".06" />
          <stop offset=".55" stopColor="#fffaf3" stopOpacity=".5" />
          <stop offset="1" stopColor="#fff4de" stopOpacity=".92" />
        </linearGradient>
        {/* A slightly softened body over a wider glow: drawn once per bank, so the blur costs nothing while it moves. */}
        <filter id="cloud-soft" x="-5%" y="-60%" width="110%" height="220%">
          <feGaussianBlur stdDeviation="5 2.6" result="glow" />
          <feGaussianBlur in="SourceGraphic" stdDeviation=".8 .45" result="body" />
          <feMerge><feMergeNode in="glow" /><feMergeNode in="glow" /><feMergeNode in="body" /></feMerge>
        </filter>
        <path id="cloud-bank" d="M-205 4q52-5 108-6 22-4 43-3 18-20 34-12 25-18 42-4 19-7 31 6 41-3 53 8 40-3 59 3 27-4 47 2l70 3-74 2q-54 2-102 0L48 6-82 5Z" />
        <path id="wisp" d="M-66 3Q58-5 111-3L214 0 188 2 61 2 0 5Z" />
      </defs>
      <g fill="url(#cloud-light)" opacity=".84" filter="url(#cloud-soft)">
        <use href="#cloud-bank" transform="translate(-5 206) scale(1.45 1.9)" />
        <use href="#wisp" transform="translate(260 189) scale(.72 .62)" />
        <use href="#cloud-bank" transform="translate(1390 172) scale(-1.35 1.1)" />
        <use href="#cloud-bank" transform="translate(1300 312) scale(-1.32 1.05)" />
        <use href="#wisp" transform="translate(1320 195) scale(-1.48 .63)" />
        <use href="#wisp" transform="translate(253 282) scale(1.02 .48)" />
      </g>
    </svg>
    <svg className="low-clouds" viewBox="0 0 1440 540" preserveAspectRatio="none">
      <g fill="url(#cloud-light)" filter="url(#cloud-soft)">
        <use href="#cloud-bank" transform="translate(72 307) scale(1.05 .95)" />
        <use href="#cloud-bank" transform="translate(1440 266) scale(-1.36 1.45)" />
        <use href="#wisp" transform="translate(34 321) scale(1.3 .7)" />
        <use href="#wisp" transform="translate(1125 345) scale(1.65 .74)" />
        <use href="#wisp" transform="translate(1070 384) scale(.87 .41)" />
        <use href="#wisp" transform="translate(1203 393) scale(1.75 .4)" />
      </g>
    </svg>
  </div>
}

// x, y, size and tilt of each bird in a 145 × 80 box. Each bird is its own layer, so its wings beat without repainting.
const birds = [[5, 52, 1, -13], [51, 23, 1.26, 9], [99, 40, .94, 15], [66, 61, .73, -18], [129, 14, .52, -10]]
function Flock() {
  return <div className="flock">
    {birds.map(([x, y, size, tilt], i) => <svg key={i} className="bird" viewBox="-11 -6 22 9" fill="#524374" style={{
      left: (x - 11 * size) / 1.45 + '%', top: (y - 6 * size) / .8 + '%', width: 22 * size / 1.45 + '%',
      rotate: tilt + 'deg', animationDelay: -i * .45 + 's' }}>
      <path d="M-11-4Q-4-5 0-.5Q4-6 11-5Q4-3 1 2L-1 2Q-5-3-11-4Z" />
    </svg>)}
  </div>
}

export function Panorama({ evening = false }: { evening?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    const intro = node.parentElement!
    const hills = node.querySelectorAll('canvas')
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    // Where CSS can tie an animation to scrolling (landing.css), the parallax runs off the main thread and keeps up with
    // the page. Elsewhere, --depth follows the scroll from here.
    const scrollDriven = CSS.supports('animation-timeline: scroll()')
    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = node
      hills.forEach((canvas, index) => drawHills(canvas, index, clientWidth, clientHeight))
      node.style.setProperty('--travel', clientHeight * .8 + 'px')
      scroll()
    })
    function scroll() {
      if (evening || scrollDriven) return
      if (window.scrollY > node.clientHeight + 450) return
      const value = motion.matches ? 0 : Math.min(node.clientHeight * .8, Math.max(0, window.scrollY))
      node.style.setProperty('--depth', value + 'px')
    }
    function follow(event: PointerEvent) {
      if (event.pointerType !== 'mouse' || motion.matches) return
      const center = event.type === 'pointerleave'
      node.style.setProperty('--look-x', center ? '0px' : (event.clientX / window.innerWidth - .5) * 24 + 'px')
      node.style.setProperty('--look-y', center ? '0px' : (event.pageY / node.clientHeight - .5) * 12 + 'px')
    }
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) resize.observe(node)
      else resize.unobserve(node)
    }, { rootMargin: '500px' })
    if (evening) visibility.observe(node)
    else {
      resize.observe(node)
      if (!scrollDriven) window.addEventListener('scroll', scroll, { passive: true })
      intro.addEventListener('pointermove', follow)
      intro.addEventListener('pointerleave', follow)
    }
    motion.addEventListener('change', scroll)
    return () => {
      resize.disconnect()
      visibility.disconnect()
      window.removeEventListener('scroll', scroll)
      intro.removeEventListener('pointermove', follow)
      intro.removeEventListener('pointerleave', follow)
      motion.removeEventListener('change', scroll)
    }
  }, [evening])
  return <div className="panorama" aria-hidden="true" ref={ref}>
    <div className="sky">
      <div className="stars">
        {Array.from({ length: 39 }, (_, i) =>
          <i key={i} style={{ left: (i * 23.18 + 4) % 100 + '%', top: (i * 59.7 + i * i * 13.2) % 100 + '%',
            '--twinkle': (i % 5) * -.78 + 's' } as CSSProperties} />)}
        <div className="meteor" />
      </div>
      <div className="sun" />
      {!evening && <><Clouds /><Flock /></>}
    </div>
    <canvas className="ridges" />
    <canvas className="forest" />
    <canvas className="pines" />
    <div className="paper-grain" />
  </div>
}
