import { loadEarthRelief } from '../lib/earth-relief'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Crosshair, Minus, Pin, Plus, RotateCcw, X, ArrowUpRight, LocateFixed } from 'lucide-react'
import {
  asnFor,
  buildMeshPairs,
  backboneSpine,
  latencyColor,
  latencyText,
  lossText,
  type MeshLink,
} from '../lib/mesh'
import { cityRules, formatGeoLocation, withPopCodes, greatCircle, nodeGeo, unit } from '../lib/geo'
import { clampGlobeZoom, dragDeltaToViewDelta, hitArc, renderGlobe, wheelZoomFactor, type Beacon, type GlobeData } from '../lib/globe-renderer'
import { flag } from '../lib/protocol'
import type { RouteTrace } from '../lib/routing'
import type { Config, Id, MetaMap, Node } from '../lib/types'
import { Modes } from './UI'
import { PairTelemetry } from './PairTelemetry'
import { PeeringMatrix } from './PeeringMatrix'

type Props = {
  nodes: Node[]
  meta: MetaMap
  config: Config
  links: MeshLink[]
  routes: ReadonlyMap<string, RouteTrace>
  tone: 'light' | 'dark'
  accent: string
  siteName: string
  connection: 'live' | 'polling' | 'connecting'
  ready: boolean
  error: string
  syncState?: string
  onChange: (patch: Partial<Config>) => void
  onNode: (id: Id) => void
}
type Hit = { x: number; y: number; beacon?: Beacon; arc?: MeshLink }
type Point = { x: number; y: number }
const initialView = { lon: 43, lat: 34, zoom: 1 }
const pointOf = (event: PointerEvent<HTMLCanvasElement>): Point => ({ x: event.clientX, y: event.clientY })
const pointerDistance = (pointers: Map<number, Point>) => {
  const [first, second] = pointers.values()
  return Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))
}

export function GlobeCanvas({
  nodes,
  meta,
  config,
  links,
  routes,
  tone,
  accent,
  siteName,
  connection,
  ready,
  error,
  syncState,
  onChange,
  onNode,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const resumeCanvas = useRef<() => void>(() => {})
  const position = useRef({ ...initialView })
  const velocity = useRef({ lon: 0, lat: 0 })
  const cameraTarget = useRef<{ lon: number; lat: number; zoom: number } | null>(null)
  const pointers = useRef(new Map<number, Point>())
  const pinch = useRef<{ distance: number; zoom: number } | null>(null)
  const interaction = useRef<{
    pointer: number
    x: number
    y: number
    startX: number
    startY: number
    time: number
    moved: boolean
  } | null>(null)
  const flyTo = useCallback((next: Partial<typeof initialView>) => {
    velocity.current = { lon: 0, lat: 0 }
    const base = cameraTarget.current ?? position.current
    cameraTarget.current = {
      lon: next.lon ?? base.lon,
      lat: Math.max(-82, Math.min(82, next.lat ?? base.lat)),
      zoom: clampGlobeZoom(next.zoom ?? base.zoom),
    }
    resumeCanvas.current()
  }, [])
  const hits = useRef<ReturnType<typeof renderGlobe>>({ beacons: [], arcs: [] })
  const [focusId, setFocus] = useState<string>()
  const [hover, setHover] = useState<Hit>()
  const [peerId, setPeerId] = useState<string>()
  const [viewMode, setViewMode] = useState<'full' | 'fan' | 'spine' | 'matrix'>('full')
  const matrix = config.showMeshMatrix && viewMode === 'matrix'
  const pairs = useMemo(() => new Map(links.map((link) => [link.key, link])), [links])
  const selected = nodes.find((node) => String(node.id) === focusId)
  const focus = selected ? focusId : undefined
  const peer = nodes.find((node) => String(node.id) === peerId)
  const forward = pairs.get(JSON.stringify([focus, peerId]))
  const reverse = pairs.get(JSON.stringify([peerId, focus]))
  const activePair = (forward ?? reverse)?.key
  const undirected = useMemo(() => buildMeshPairs(links), [links])

  const spine = useMemo(() => backboneSpine(undirected), [undirected])
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setFocus(undefined)
        setPeerId(undefined)
        setHover(undefined)
        setViewMode((mode) => (mode === 'fan' ? 'full' : mode))
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  const rules = useMemo(() => cityRules(config.cityRulesText), [config.cityRulesText])
  const beacons = useMemo(
    () =>
      withPopCodes(
        nodes.flatMap((node) => {
          const item = meta[String(node.id)]
          const geo = nodeGeo(node, item, rules)
          const peer = asnFor(node, item)
          return geo ? [{ node, geo, asn: (peer.inferred ? '≈' : '') + peer.asn }] : []
        }),
      ),
    [nodes, meta, rules],
  )
  const arcData = useMemo(() => {
    if (peerId) return forward ? [forward] : reverse ? [reverse] : []
    if (!config.showMeshArcs) return []
    if (viewMode === 'spine') return spine.map((pair) => pair.link)
    if (focus)
      return undirected.flatMap(({ link, reverse }) =>
        String(link.source.id) === focus ? [link] : String(link.target.id) === focus ? [reverse ?? link] : [],
      )
    return undirected.map((pair) => pair.link)
  }, [config.showMeshArcs, focus, forward, reverse, peerId, undirected, spine, viewMode])
  const [texture, setTexture] = useState<ImageData>()
  useEffect(() => {
    let mounted = true
    void loadEarthRelief()
      .then((image) => {
        if (mounted) setTexture(image)
      })
      .catch(() => {})
    return () => {
      mounted = false
    }
  }, [])
  const live = useRef<{
    detailed?: boolean
    matrix: boolean
    data: GlobeData
    prefs: typeof config
    tone: typeof tone
    accent: string
    focus?: string
    hover?: string
    pointerHover?: boolean
  }>({
    matrix,
    data: { beacons, links: arcData, routes, texture },
    prefs: config,
    tone,
    accent,
  })
  live.current = {
    matrix,
    data: { beacons, links: arcData, routes, texture },
    prefs: config,
    tone,
    accent,
    focus,
    hover: activePair ?? hover?.arc?.key,
    pointerHover: !!hover,
    detailed: viewMode !== 'full',
  }

  useEffect(() => {
    const element = canvas.current
    const host = viewport.current
    const ctx = element?.getContext('2d')
    if (!element || !host || !ctx) return
    let raf = 0
    let last = 0
    let width = 0
    let height = 0
    let dpr = 0
    let inView = true
    let lastDraw: { state: typeof live.current; lon: number; lat: number; zoom: number; moving: boolean } | undefined
    const quiet = matchMedia('(prefers-reduced-motion: reduce)')
    const scale = () => {
      lastDraw = undefined
      const box = element.getBoundingClientRect()
      width = box.width
      height = box.height
      dpr = Math.min(devicePixelRatio || 1, 2)
      element.width = Math.max(1, Math.round(width * dpr))
      element.height = Math.max(1, Math.round(height * dpr))
      ctx.setTransform(element.width / (width || 1), 0, 0, element.height / (height || 1), 0, 0)
    }
    const canDraw = () => inView && !document.hidden && !live.current.matrix
    const resume = () => {
      if (!raf && canDraw()) raf = requestAnimationFrame(frame)
    }
    const frame = (time: number) => {
      raf = 0
      if (!canDraw()) return
      const view = position.current
      const vel = velocity.current
      const target = cameraTarget.current
      const current = live.current
      const dtMs = last > 0 ? Math.min(Math.max(time - last, 0), 50) : 16.667
      const dt = dtMs / 1000
      last = time

      const { data, prefs, tone, accent, focus, hover } = current
      const flat = prefs.globeMode === 'raster-flat'
      let cameraAnimating = false

      if (pointers.current.size) {
        cameraAnimating = true
      } else if (target) {
        if (quiet.matches) {
          view.lon = target.lon
          view.lat = target.lat
          view.zoom = target.zoom
          cameraTarget.current = null
        } else {
          const alpha = 1 - Math.exp(-dt * 9.5)
          const dLon = ((((target.lon - view.lon + 540) % 360) + 360) % 360) - 180
          const dLat = target.lat - view.lat
          const dZoom = target.zoom - view.zoom
          view.lon += dLon * alpha
          view.lat += dLat * alpha
          view.zoom += dZoom * alpha
          if (Math.abs(dLon) < 0.04 && Math.abs(dLat) < 0.04 && Math.abs(dZoom) < 0.0015) {
            view.lon = target.lon
            view.lat = target.lat
            view.zoom = target.zoom
            cameraTarget.current = null
          } else {
            cameraAnimating = true
          }
        }
      } else {
        if (!quiet.matches && (Math.abs(vel.lon) > 0.15 || Math.abs(vel.lat) > 0.15)) {
          view.lon += vel.lon * dt
          const nextLat = view.lat + vel.lat * dt
          if (nextLat > 82 || nextLat < -82) {
            view.lat = Math.max(-82, Math.min(82, nextLat))
            vel.lat = 0
          } else {
            view.lat = nextLat
          }
          const decay = Math.exp(-dt * 4.6)
          vel.lon *= decay
          vel.lat *= decay
          if (Math.abs(vel.lon) <= 0.15) vel.lon = 0
          if (Math.abs(vel.lat) <= 0.15) vel.lat = 0
          cameraAnimating = Math.abs(vel.lon) > 0 || Math.abs(vel.lat) > 0
        } else if (!quiet.matches && !current.pointerHover && !flat && prefs.globeAutoRotate) {
          view.lon += dt * 9.0
          cameraAnimating = true
        }
      }

      view.lat = Math.max(-82, Math.min(82, view.lat))
      view.lon = ((((view.lon + 180) % 360) + 360) % 360) - 180

      const dirty =
        lastDraw?.state !== current ||
        lastDraw.lon !== view.lon ||
        lastDraw.lat !== view.lat ||
        lastDraw.zoom !== view.zoom ||
        lastDraw.moving !== cameraAnimating
      const animated =
        !quiet.matches &&
        (cameraAnimating || data.links.length > 0 || Boolean(focus) || prefs.globeMode === 'nebula-globe')

      if ((animated || dirty) && width > 0 && height > 0) {
        if (dpr !== Math.min(devicePixelRatio || 1, 2)) scale()
        lastDraw = { state: current, lon: view.lon, lat: view.lat, zoom: view.zoom, moving: cameraAnimating }
        hits.current = renderGlobe(ctx, data, {
          ...view,
          width,
          height,
          time,
          mode: prefs.globeMode,
          light: tone === 'light',
          accent,
          focus,
          hover,
          detailed: current.detailed,
          motion: !quiet.matches,
          showAsn: prefs.showAsnLabels,
          interactive: cameraAnimating,
        })
      }
      resume()
    }
    const size = new ResizeObserver(scale)
    size.observe(host)
    const intersection = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true
      if (inView) last = 0
      resume()
    })
    intersection.observe(host)
    scale()
    resumeCanvas.current = resume
    const onVisible = () => {
      if (!document.hidden) last = 0
      resume()
    }
    document.addEventListener('visibilitychange', onVisible)
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (pointers.current.size) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1
      const base = cameraTarget.current ?? position.current
      flyTo({ zoom: base.zoom * wheelZoomFactor(event.deltaY * unit) })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    resume()
    return () => {
      size.disconnect()
      intersection.disconnect()
      document.removeEventListener('visibilitychange', onVisible)
      element.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(raf)
    }
  }, [flyTo])
  useEffect(() => {
    resumeCanvas.current()
  }, [matrix])

  const reset = () => {
    flyTo(config.globeMode === 'raster-flat' ? { ...initialView, lon: 0, lat: 0 } : { ...initialView })
    setFocus(undefined)
    setViewMode('full')
    setHover(undefined)
    setPeerId(undefined)
  }
  const changeMode: Props['onChange'] = (patch) => {
    if (patch.globeMode === 'raster-flat' || (config.globeMode === 'raster-flat' && patch.globeMode)) {
      cameraTarget.current = null
      velocity.current = { lon: 0, lat: 0 }
      position.current =
        patch.globeMode === 'raster-flat' ? { ...initialView, lon: 0, lat: 0 } : { ...initialView }
    }
    onChange(patch)
  }
  const lastMode = useRef<Config['globeMode'] | undefined>(undefined)
  useEffect(() => {
    if (config.globeMode === 'raster-flat' || lastMode.current === 'raster-flat') {
      cameraTarget.current = null
      velocity.current = { lon: 0, lat: 0 }
      position.current =
        config.globeMode === 'raster-flat' ? { ...initialView, lon: 0, lat: 0 } : { ...initialView }
    }
    lastMode.current = config.globeMode
  }, [config.globeMode])

  const zoom = (factor: number) => {
    const base = cameraTarget.current ?? position.current
    flyTo({ zoom: base.zoom * factor })
  }
  const lookup = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left,
      y = event.clientY - box.top
    const near = hits.current.beacons.find((p) => Math.hypot(x - p.x, y - p.y) < 10)
    const beacon = (
      near ??
      hits.current.beacons.find(
        ({ label }) =>
          label && x >= label.x && x <= label.x + label.width && y >= label.y && y <= label.y + label.height,
      )
    )?.beam
    const arc = beacon ? undefined : hitArc(x, y, hits.current.arcs)
    return beacon || arc ? { x, y, beacon, arc } : undefined
  }
  function selectNode(id: string, center = true) {
    setViewMode(id ? 'fan' : 'full')
    setFocus(id || undefined)
    setPeerId(undefined)
    setHover(undefined)
    const beacon = beacons.find((item) => String(item.node.id) === id)
    if (center && beacon) flyTo({ lon: beacon.geo.lng, lat: beacon.geo.lat })
  }
  function selectPair(link: MeshLink, nodeId = String(link.source.id)) {
    setViewMode('fan')
    setFocus(nodeId)
    setPeerId(String(link.source.id) === nodeId ? String(link.target.id) : String(link.source.id))
    setHover(undefined)
    const a = link.sourceGeo,
      b = link.targetGeo
    if (a && b) {
      const [x, y, z] = greatCircle(unit(a.lat, a.lng), unit(b.lat, b.lng), 0.5)
      flyTo({
        lon: (Math.atan2(x, z) * 180) / Math.PI,
        lat: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI,
        zoom: initialView.zoom,
      })
    }
  }
  function connect(id: string) {
    if (!focus || id === focus) {
      selectNode(id, false)
      return
    }
    const link = pairs.get(JSON.stringify([focus, id])) ?? pairs.get(JSON.stringify([id, focus]))
    if (link) selectPair(link, focus)
    else {
      setPeerId(id)
      setHover(undefined)
    }
  }
  const startDrag = (pointer: number, { x, y }: Point, moved = false) => {
    interaction.current = {
      pointer, x, y, startX: x, startY: y,
      time: performance.now(),
      moved,
    }
  }
  const begin = (event: PointerEvent<HTMLCanvasElement>) => {
    const active = pointers.current
    if (event.button !== 0 || active.size >= 2) return
    event.currentTarget.setPointerCapture(event.pointerId)
    cameraTarget.current = null
    velocity.current = { lon: 0, lat: 0 }
    const point = pointOf(event)
    active.set(event.pointerId, point)
    if (active.size === 2) {
      interaction.current = null
      pinch.current = { distance: pointerDistance(active), zoom: position.current.zoom }
    } else {
      startDrag(event.pointerId, point)
    }
    event.currentTarget.style.cursor = 'grabbing'
    setHover(undefined)
    resumeCanvas.current()
  }
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const active = pointers.current
    if (!active.has(event.pointerId)) {
      if (!active.size && event.pointerType !== 'touch') setHover(lookup(event))
      return
    }
    active.set(event.pointerId, pointOf(event))
    if (pinch.current) {
      position.current.zoom = clampGlobeZoom(pinch.current.zoom * (pointerDistance(active) / pinch.current.distance))
      resumeCanvas.current()
      return
    }
    const drag = interaction.current
    if (!drag || drag.pointer !== event.pointerId) return
    const now = performance.now()
    const dt = Math.max(0.004, Math.min(0.08, (now - drag.time) / 1000))
    const x = event.clientX - drag.x,
      y = event.clientY - drag.y
    const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 4
    const box = event.currentTarget.getBoundingClientRect()
    const delta = dragDeltaToViewDelta(x, y, {
      ...position.current,
      width: box.width,
      height: box.height,
      mode: config.globeMode,
    })
    position.current.lon += delta.lon
    position.current.lat = Math.max(-82, Math.min(82, position.current.lat + delta.lat))
    const instLon = Math.max(-240, Math.min(240, delta.lon / dt))
    const instLat = Math.max(-180, Math.min(180, delta.lat / dt))
    velocity.current = {
      lon: velocity.current.lon * 0.45 + instLon * 0.55,
      lat: velocity.current.lat * 0.45 + instLat * 0.55,
    }
    interaction.current = { ...drag, x: event.clientX, y: event.clientY, time: now, moved }
    resumeCanvas.current()
  }
  const end = (event: PointerEvent<HTMLCanvasElement>) => {
    const active = pointers.current
    if (!active.delete(event.pointerId)) return
    if (pinch.current) {
      pinch.current = null
      const remaining = active.entries().next().value
      if (remaining) startDrag(remaining[0], remaining[1], true)
      return
    }
    const drag = interaction.current
    if (!drag || drag.pointer !== event.pointerId) return
    interaction.current = null
    event.currentTarget.style.cursor = ''
    if (event.type !== 'pointerup' || performance.now() - drag.time > 85) {
      velocity.current = { lon: 0, lat: 0 }
    }
    if (event.type !== 'pointerup' || drag.moved) return
    velocity.current = { lon: 0, lat: 0 }
    const hit = lookup(event)
    if (hit?.beacon) connect(String(hit.beacon.node.id))
    else if (hit?.arc) selectPair(hit.arc)
    else {
      selectNode('')
    }
  }
  const onKey = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [10, 0],
      ArrowRight: [-10, 0],
      ArrowUp: [0, -10],
      ArrowDown: [0, 10],
    }
    const direction = directions[event.key]
    if (direction) {
      event.preventDefault()
      const base = cameraTarget.current ?? position.current
      flyTo({ lon: base.lon + direction[0], lat: base.lat + direction[1] })
    } else if (event.key === '+' || event.key === '-') {
      event.preventDefault()
      zoom(event.key === '+' ? 1.15 : 0.87)
    }
  }

  const flat = config.globeMode === 'raster-flat'
  const empty = !links.length && (ready || !!error)
  const status = connection === 'live' ? '实时' : connection === 'polling' ? '轮询' : '连接中'
  return (
    <div className="glass globe" ref={viewport} data-view={matrix ? 'matrix' : 'topology'}>
      <canvas
        ref={canvas}
        aria-label="全球网络拓扑，方向键旋转，加减键缩放"
        tabIndex={matrix ? -1 : 0}
        aria-hidden={matrix}
        onKeyDown={onKey}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onPointerLeave={() => setHover(undefined)}
        style={{ cursor: hover ? 'pointer' : undefined }}
      />
      <div className="stage-top">
        <div className="hud stage-switch" aria-label="拓扑视图">
          {(
            [
              ['full', '全网互联'],
              ['fan', '聚焦扇出'],
              ['spine', '核心骨干'],
              ['matrix', '互联矩阵'],
            ] as const
          ).map(
            ([mode, label]) =>
              (mode !== 'matrix' || config.showMeshMatrix) && (
                <button
                  key={mode}
                  aria-pressed={viewMode === mode}
                  onClick={() => {
                    if (mode === 'fan') {
                      selectNode(focus ?? String(nodes[0]?.id ?? ''))
                      return
                    }
                    setFocus(undefined)
                    setPeerId(undefined)
                    setHover(undefined)
                    setViewMode(mode)
                  }}
                >
                  {label}
                </button>
              ),
          )}
        </div>
        <div className="stage-tools">
          {!matrix && (
            <>
              <Modes compact value={config.globeMode} onChange={(globeMode) => changeMode({ globeMode })} />
              <div className="hud globe-controls" aria-label="地球控制">
                <button className="icon-button" title="放大" aria-label="放大地球" onClick={() => zoom(1.16)}>
                  <Plus size={16} />
                </button>
                <button className="icon-button" title="缩小" aria-label="缩小地球" onClick={() => zoom(0.86)}>
                  <Minus size={16} />
                </button>
                <button className="icon-button" title="重置视角" aria-label="重置视角" onClick={reset}>
                  <Crosshair size={16} />
                </button>
                <button
                  className="icon-button"
                  title="自动旋转"
                  aria-label="自动旋转"
                  disabled={flat}
                  aria-pressed={config.globeAutoRotate}
                  onClick={() => {
                    if (!config.globeAutoRotate) {
                      selectNode('', false)
                      cameraTarget.current = null
                      velocity.current = { lon: 0, lat: 0 }
                      resumeCanvas.current()
                    }
                    onChange({ globeAutoRotate: !config.globeAutoRotate })
                  }}
                >
                  <RotateCcw size={15} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      {matrix ? (
        <PeeringMatrix
          nodes={nodes}
          codes={new Map(beacons.map((b) => [String(b.node.id), b.pop]))}
          meta={meta}
          pairs={pairs}
          showAsn={config.showAsnLabels}
          onSelect={selectPair}
        />
      ) : (
        <>
          {selected && !peer && (
            <div className="hud pin-banner" role="status">
              <Pin size={12} aria-hidden="true" /> 已固定起点 · {selected.name}
              {config.showAsnLabels &&
                ' (' + (beacons.find((b) => String(b.node.id) === focus)?.asn || 'ASN 未知') + ')'}{' '}
              · 请点击另一节点连线
            </div>
          )}
          {selected && peer && (
            <PairTelemetry
              a={selected}
              b={peer}
              meta={meta}
              city={(id) => beacons.find((b) => String(b.node.id) === String(id))?.geo.city}
              forward={forward}
              reverse={reverse}
              trace={(forward && routes.get(forward.key)) ?? (reverse && routes.get(reverse.key))}
              is2D={flat}
              onAnchor={() => selectNode(String(peer.id))}
              onNode={onNode}
              clear={() => selectNode('')}
            />
          )}
          {selected && !peer && (
            <aside className="hud peering-card" aria-label="节点直连">
              <header>
                <strong>{selected.name} · 对等节点</strong>
                <button className="icon-button" aria-label="解除固定 (Esc)" onClick={() => selectNode('')}>
                  <X size={14} />
                </button>
              </header>
              <small>
                {config.showAsnLabels && (asnFor(selected, meta[String(selected.id)]).asn || 'ASN 未知')}
              </small>
              <div className="peer-list">
                {nodes
                  .filter((node) => node.id !== selected.id)
                  .map((peer) => {
                    const outgoing = pairs.get(JSON.stringify([String(selected.id), String(peer.id)]))
                    const incoming = pairs.get(JSON.stringify([String(peer.id), String(selected.id)]))
                    const link = outgoing ?? incoming
                    const asn = asnFor(peer, meta[String(peer.id)]).asn
                    return link ? (
                      <button
                        key={link.key}
                        aria-pressed={activePair === link.key}
                        onClick={() => selectPair(link, String(selected.id))}
                      >
                        <span>
                          {link === outgoing ? '→' : '←'} {peer.name}
                          {config.showAsnLabels && <small>{asn || 'ASN 未知'}</small>}
                        </span>
                        <span className={`reading tone-${latencyColor(link.probe.latest, link.probe.loss)}`}>
                          {latencyText(link.probe.latest)}
                          <small>{lossText(link.probe.loss)}</small>
                        </span>
                      </button>
                    ) : (
                      <button key={peer.id} onClick={() => connect(String(peer.id))}>
                        <span>
                          → {peer.name}
                          {config.showAsnLabels && <small>{asn || 'ASN 未知'}</small>}
                        </span>
                        <small>待测</small>
                      </button>
                    )
                  })}
              </div>
              <button className="detail-link" onClick={() => onNode(selected.id)}>
                节点详情 <ArrowUpRight size={12} />
              </button>
            </aside>
          )}
          {hover?.beacon && (
            <div
              className="hud globe-tooltip"
              style={{
                left: Math.max(6, Math.min(hover.x + 14, (viewport.current?.clientWidth ?? 420) - 206)),
                top: Math.max(55, hover.y - 49),
              }}
            >
              <strong className="geo-label">{flag(hover.beacon.node.country)} {hover.beacon.node.name}</strong>
              <small className="geo-label">{formatGeoLocation(hover.beacon.geo.city, hover.beacon.node.country)}</small>
              <small>{hover.beacon.pop}{config.showAsnLabels && ` · ${hover.beacon.asn || 'ASN 未知'}`}</small>
            </div>
          )}
        </>
      )}
      <div className="stage-bottom">
        {(empty || error || !ready || syncState) && (
          <div className="hud mesh-notice">
            <span role="status">
              {syncState ||
                error ||
                (!ready
                  ? '正在读取互测数据…'
                  : '暂未配置节点间直连探针（管理员登录后自动部署并识别 ASN）')}
            </span>
          </div>
        )}
        {!matrix && (
          <div className="stage-foot">
            {flat && <span className="hud detour-pill">2D 绕路轨迹</span>}
            {!!nodes.length && (
              <label className="node-picker hud">
                <span className="stage-live" title={siteName}>
                  {status}
                </span>
                <LocateFixed size={13} />
                <select
                  aria-label="定位节点"
                  value={selected ? focus : ''}
                  onChange={(event) => selectNode(event.target.value)}
                >
                  <option value="">定位节点</option>
                  {nodes.map((node) => (
                    <option key={node.id} value={String(node.id)}>
                      {node.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
