import { loadEarthRelief } from '../lib/earth-relief'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react'
import { Crosshair, Minus, Plus, RefreshCw, X, ArrowUpRight, LocateFixed } from 'lucide-react'
import {
  asnFor,
  buildMeshPairs,
  latencyColor,
  latencyText,
  lossText,
  type MeshLink,
} from '../lib/mesh'
import { formatGeoLocation, withPopCodes } from '../lib/geo'
import { clampGlobeLatitude, clampGlobeZoom, dragDeltaToViewDelta, hitEndpoint, hitGlobe, renderGlobe, shouldAutoRotate, wheelZoomFactor, zoomAtPointer, type Beacon, type GlobeData } from '../lib/globe-renderer'
import { flag } from '../lib/protocol'
import type { RouteTrace } from '../lib/routing'
import type { Config, Geo, Id, MetaMap, Node } from '../lib/types'
import { Modes } from './UI'
import { PairTelemetry } from './PairTelemetry'
import { PeeringMatrix } from './PeeringMatrix'

type Props = {
  nodes: Node[]
  meta: MetaMap
  geography: ReadonlyMap<string, Geo | undefined>
  config: Config
  links: MeshLink[]
  routes: ReadonlyMap<string, RouteTrace>
  tone: 'light' | 'dark'
  accent: string
  siteName: string
  admin?: boolean
  meshPausedReason?: 'manual' | 'theme-switch'
  onResumeMesh?: () => void
  onOpenStudio?: () => void
  connection: 'live' | 'polling' | 'connecting'
  ready: boolean
  error: string
  syncState?: string
  onDismissSync?: () => void
  onChange: (patch: Partial<Config>) => void
  onNode: (id: Id) => void
}
type Hit = { x: number; y: number; beacon?: Beacon; arc?: MeshLink }
type Point = { x: number; y: number }
const initialView = { lon: 35, lat: 36, zoom: 1 }
const pointOf = (event: MouseEvent<HTMLCanvasElement>): Point => ({ x: event.clientX, y: event.clientY })
const relativePoint = (point: Point, element: HTMLCanvasElement): Point => {
  const box = element.getBoundingClientRect()
  return { x: point.x - box.left, y: point.y - box.top }
}
const pointerDistance = (pointers: Map<number, Point>) => {
  const [first, second] = pointers.values()
  return Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))
}

export function GlobeCanvas({
  nodes,
  meta,
  geography,
  config,
  links,
  routes,
  tone,
  accent,
  siteName,
  admin,
  meshPausedReason,
  onResumeMesh,
  onOpenStudio,
  connection,
  ready,
  error,
  syncState,
  onDismissSync,
  onChange,
  onNode,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const stageTop = useRef<HTMLDivElement>(null)
  const stageBottom = useRef<HTMLDivElement>(null)
  const tooltip = useRef<HTMLDivElement>(null)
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
    passive: boolean
    downHit?: Hit
  } | null>(null)
  const flyTo = useCallback((next: Partial<typeof initialView>) => {
    velocity.current = { lon: 0, lat: 0 }
    const base = cameraTarget.current ?? position.current
    cameraTarget.current = {
      lon: next.lon ?? base.lon,
      lat: next.lat ?? base.lat,
      zoom: clampGlobeZoom(next.zoom ?? base.zoom),
    }
    resumeCanvas.current()
  }, [])
  const hits = useRef<ReturnType<typeof renderGlobe>>({ beacons: [], endpoints: [], arcs: [] })
  const [focusId, setFocus] = useState<string>()
  const [hoverState, setHoverState] = useState<{ hit?: Hit; route?: string }>({})
  const hover = hoverState.hit
  const hoverPointer = useRef<Point | undefined>(undefined)
  const currentHover = useRef(hoverState)
  const updateHover = useCallback((point?: Point, preserveRoute = false) => {
    const current = currentHover.current
    const hit: Hit | undefined = point && hitGlobe(point.x, point.y, hits.current)
    // Keep the preview visible while the pointer is over one of its passive markers.
    const passive = point && !hit && hitEndpoint(point.x, point.y, hits.current.endpoints)
    const route = hit?.arc?.key ?? (passive || preserveRoute ? current.route : undefined)
    if (route === current.route && hit?.beacon === current.hit?.beacon &&
      hit?.arc === current.hit?.arc && (!hit?.beacon || (hit.x === current.hit?.x && hit.y === current.hit?.y))) return
    currentHover.current = { hit, route }
    setHoverState(currentHover.current)
  }, [])
  const clearHover = useCallback((preserveRoute = false) => {
    hoverPointer.current = undefined
    updateHover(undefined, preserveRoute)
  }, [updateHover])
  const [peerId, setPeerId] = useState<string>()
  const [viewMode, setViewMode] = useState<'points' | 'matrix'>('points')
  const clearSelection = useCallback(() => {
    cameraTarget.current = null
    velocity.current = { lon: 0, lat: 0 }
    setFocus(undefined)
    setPeerId(undefined)
    clearHover()
    resumeCanvas.current()
  }, [clearHover])
  const matrix = config.showMeshMatrix && viewMode === 'matrix'
  const pairs = useMemo(() => new Map(links.map((link) => [link.key, link])), [links])
  const selected = nodes.find((node) => String(node.id) === focusId)
  const focus = selected ? focusId : undefined
  const peer = focus ? nodes.find((node) => String(node.id) === peerId) : undefined
  const activePeer = peer && String(peer.id)
  const forward = pairs.get(JSON.stringify([focus, activePeer]))
  const reverse = pairs.get(JSON.stringify([activePeer, focus]))
  const activePair = (forward ?? reverse)?.key
  const undirected = useMemo(() => buildMeshPairs(links), [links])

  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        clearSelection()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [clearSelection])
  const beacons = useMemo(
    () =>
      withPopCodes(
        nodes.flatMap((node) => {
          const item = meta[String(node.id)]
          const geo = geography.get(String(node.id))
          const peer = asnFor(node, item)
          return geo ? [{ node, geo, asn: (peer.inferred ? '≈' : '') + peer.asn }] : []
        }),
      ),
    [nodes, meta, geography],
  )
  const arcData = useMemo(() => {
    if (!focus) return []
    if (activePeer) return forward ? [forward] : reverse ? [reverse] : []
    if (!config.showMeshArcs) return []
    return undirected.flatMap(({ link, reverse }) =>
      String(link.source.id) === focus ? [link] : String(link.target.id) === focus ? [reverse ?? link] : [],
    )
  }, [config.showMeshArcs, focus, forward, reverse, activePeer, undirected])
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
    matrix: boolean
    data: GlobeData
    prefs: typeof config
    tone: typeof tone
    accent: string
    focus?: string
    hover?: string
    pair?: string
    peer?: string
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
    hover: hoverState.route,
    pair: activePair,
    peer: activePeer,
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
    let topSafe = 0
    let bottomSafe = 0
    let inView = true
    let lastDraw: { state: typeof live.current; lon: number; lat: number; zoom: number; moving: boolean } | undefined
    const quiet = matchMedia('(prefers-reduced-motion: reduce)')
    const scale = () => {
      lastDraw = undefined
      const box = element.getBoundingClientRect()
      topSafe = Math.max(6, Math.ceil((stageTop.current?.getBoundingClientRect().bottom ?? box.top) - box.top + 5))
      bottomSafe = Math.max(6, Math.ceil(box.bottom - (stageBottom.current?.getBoundingClientRect().top ?? box.bottom) + 5))
      resumeCanvas.current()
      if (width === box.width && height === box.height && dpr === (devicePixelRatio || 1)) return
      width = box.width
      height = box.height
      dpr = devicePixelRatio || 1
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

      const { data, prefs, tone, accent, focus, hover, pair, peer } = current
      const mode = prefs.globeMode
      const autoRotate = shouldAutoRotate(mode, prefs.globeAutoRotate, focus)
      const clampLat = (lat: number, zoom: number) => clampGlobeLatitude(lat, { width, height, zoom, mode })
      const interacting = Boolean(interaction.current || pointers.current.size)
      let cameraAnimating = false

      if (interacting) {
        cameraAnimating = true
      } else if (target) {
        target.lat = clampLat(target.lat, target.zoom)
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
      } else if (!autoRotate && !quiet.matches && (Math.abs(vel.lon) > 0.15 || Math.abs(vel.lat) > 0.15)) {
        view.lon += vel.lon * dt
        const nextLat = view.lat + vel.lat * dt
        view.lat = clampLat(nextLat, view.zoom)
        if (view.lat !== nextLat) vel.lat = 0
        const decay = Math.exp(-dt * 4.6)
        vel.lon *= decay
        vel.lat *= decay
        if (Math.abs(vel.lon) <= 0.15) vel.lon = 0
        if (Math.abs(vel.lat) <= 0.15) vel.lat = 0
        cameraAnimating = Math.abs(vel.lon) > 0 || Math.abs(vel.lat) > 0
      }

      if (autoRotate && !interacting) {
        const rotation = dt * 10.0
        view.lon += rotation
        if (cameraTarget.current) cameraTarget.current.lon += rotation
        cameraAnimating = true
      }

      view.lat = clampLat(view.lat, view.zoom)
      view.lon = ((((view.lon + 180) % 360) + 360) % 360) - 180

      if (dpr !== (devicePixelRatio || 1)) scale()
      const dirty =
        lastDraw?.state !== current ||
        lastDraw.lon !== view.lon ||
        lastDraw.lat !== view.lat ||
        lastDraw.zoom !== view.zoom ||
        lastDraw.moving !== cameraAnimating
      const animated = cameraAnimating || (!quiet.matches && data.beacons.length > 0)

      if ((animated || dirty) && width > 0 && height > 0) {
        lastDraw = { state: current, lon: view.lon, lat: view.lat, zoom: view.zoom, moving: cameraAnimating }
        hits.current = renderGlobe(ctx, data, {
          ...view,
          width,
          height,
          dpr,
          time,
          mode,
          light: tone === 'light',
          accent,
          focus,
          hover,
          pair,
          peer,
          motion: !quiet.matches,
          showAsn: prefs.showAsnLabels,
          interactive: cameraAnimating,
          topSafe,
          bottomSafe,
        })
        if (hoverPointer.current) updateHover(relativePoint(hoverPointer.current, element))
      }
      if (animated) resume()
    }
    const size = new ResizeObserver(scale)
    size.observe(host)
    if (stageTop.current) size.observe(stageTop.current)
    if (stageBottom.current) size.observe(stageBottom.current)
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
    quiet.addEventListener('change', resume)
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      if (pointers.current.size) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1
      const base = cameraTarget.current ?? position.current
      const box = element.getBoundingClientRect()
      clearHover()
      flyTo(zoomAtPointer(
        { ...base, width, height, mode: live.current.prefs.globeMode },
        wheelZoomFactor(event.deltaY * unit),
        event.clientX - box.left,
        event.clientY - box.top,
      ))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    resume()
    return () => {
      size.disconnect()
      intersection.disconnect()
      document.removeEventListener('visibilitychange', onVisible)
      quiet.removeEventListener('change', resume)
      element.removeEventListener('wheel', onWheel)
      cancelAnimationFrame(raf)
      resumeCanvas.current = () => {}
    }
  }, [clearHover, flyTo, updateHover])
  useEffect(() => {
    resumeCanvas.current()
  }, [matrix, arcData, beacons, routes, texture, config, focus, hoverState.route, tone, accent, viewMode, activePair, activePeer])

  useLayoutEffect(() => {
    const tip = tooltip.current
    const host = viewport.current
    if (!hover?.beacon || !tip || !host) return
    const positionTip = () => {
      const { width, height } = tip.getBoundingClientRect()
      const left = hover.x + 14 + width <= host.clientWidth - 6 ? hover.x + 14 : hover.x - width - 14
      const top = hover.y - height - 8 >= 6 ? hover.y - height - 8 : hover.y + 12
      tip.style.left = Math.max(6, Math.min(host.clientWidth - width - 6, left)) + 'px'
      tip.style.top = Math.max(6, Math.min(host.clientHeight - height - 6, top)) + 'px'
    }
    positionTip()
    const size = new ResizeObserver(positionTip)
    size.observe(host)
    size.observe(tip)
    const dismiss = () => clearHover()
    window.addEventListener('touchstart', dismiss, { capture: true, passive: true })
    return () => {
      size.disconnect()
      window.removeEventListener('touchstart', dismiss, true)
    }
  }, [hover, clearHover])

  const reset = () => {
    clearSelection()
    flyTo(config.globeMode === 'raster-flat' ? { ...initialView, lon: 0, lat: 0 } : { ...initialView })
    setViewMode('points')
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
  const lookup = (event: MouseEvent<HTMLCanvasElement>): Hit | undefined => {
    const { x, y } = relativePoint(pointOf(event), event.currentTarget)
    return hitGlobe(x, y, hits.current)
  }
  const overEndpoint = (event: MouseEvent<HTMLCanvasElement>) => {
    const { x, y } = relativePoint(pointOf(event), event.currentTarget)
    return hitEndpoint(x, y, hits.current.endpoints)
  }
  function selectNode(id: string, center = true) {
    if (!id) {
      clearSelection()
      return
    }
    cameraTarget.current = null
    velocity.current = { lon: 0, lat: 0 }
    setViewMode('points')
    setFocus(id)
    setPeerId(undefined)
    clearHover()
    const beacon = beacons.find((item) => String(item.node.id) === id)
    if (center && beacon) flyTo({ lon: beacon.geo.lng, lat: beacon.geo.lat })
  }
  function selectPair(link: MeshLink, nodeId = String(link.source.id)) {
    cameraTarget.current = null
    velocity.current = { lon: 0, lat: 0 }
    setViewMode('points')
    setFocus(nodeId)
    setPeerId(String(link.source.id) === nodeId ? String(link.target.id) : String(link.source.id))
    clearHover()
  }
  const startDrag = (pointer: number, { x, y }: Point, moved = false, passive = false, downHit?: Hit) => {
    interaction.current = {
      pointer, x, y, startX: x, startY: y,
      time: performance.now(),
      moved,
      passive,
      downHit,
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
    const downHit = lookup(event)
    const passive = !downHit && overEndpoint(event)
    if (active.size === 2) {
      interaction.current = null
      pinch.current = { distance: pointerDistance(active), zoom: position.current.zoom }
    } else {
      startDrag(event.pointerId, point, false, passive, downHit)
    }
    event.currentTarget.style.cursor = 'grabbing'
    clearHover(passive)
    resumeCanvas.current()
  }
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    const active = pointers.current
    if (!active.has(event.pointerId)) {
      if (!active.size && event.pointerType !== 'touch') {
        hoverPointer.current = pointOf(event)
        updateHover(relativePoint(hoverPointer.current, event.currentTarget))
      }
      return
    }
    const box = event.currentTarget.getBoundingClientRect()
    const dimensions = { width: box.width, height: box.height, mode: config.globeMode }
    active.set(event.pointerId, pointOf(event))
    if (pinch.current) {
      position.current.zoom = clampGlobeZoom(pinch.current.zoom * (pointerDistance(active) / pinch.current.distance))
      position.current.lat = clampGlobeLatitude(position.current.lat, { ...dimensions, zoom: position.current.zoom })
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
    if (moved && !drag.moved) clearHover()
    const delta = dragDeltaToViewDelta(x, y, {
      ...position.current,
      ...dimensions,
    })
    position.current.lon += delta.lon
    position.current.lat = clampGlobeLatitude(position.current.lat + delta.lat, { ...dimensions, zoom: position.current.zoom })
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
    const hit = lookup(event) ?? drag.downHit
    if (drag.passive || (!hit && overEndpoint(event))) return
    if (hit?.beacon) {
      const id = String(hit.beacon.node.id)
      if (!focus) {
        selectNode(id, false)
      } else if (id === focus) {
        clearSelection()
      } else {
        setPeerId(id === activePeer ? undefined : id)
        clearHover()
      }
    } else if (hit?.arc) selectPair(hit.arc, focus)
    else clearSelection()
  }
  const onKey = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [10, 0],
      ArrowRight: [-10, 0],
      ArrowUp: [0, -10],
      ArrowDown: [0, 10],
    }
    const direction = Object.hasOwn(directions, event.key) ? directions[event.key] : undefined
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
    <>
      <div className="globe-stage">
        <div
          className={flat || matrix ? 'glass globe' : 'globe globe-open'}
          ref={viewport}
          data-view={matrix ? 'matrix' : 'topology'}
          data-mode={config.globeMode}
        >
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
            onPointerLeave={() => clearHover()}
            onDoubleClick={(event) => { if (!lookup(event) && !overEndpoint(event)) reset() }}
            style={{ cursor: hover ? 'pointer' : 'grab' }}
          />
          <div className="stage-top" ref={stageTop}>
            <div className="hud stage-switch" aria-label="拓扑视图">
              <button aria-pressed={!matrix} onClick={() => setViewMode('points')}>光点拓扑</button>
              {config.showMeshMatrix && (
                <button aria-pressed={matrix} onClick={() => {
                  clearSelection()
                  setViewMode('matrix')
                }}>互联矩阵</button>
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
                      title={
                        flat
                          ? '2D 地图不支持自动旋转'
                          : config.globeAutoRotate && focus
                            ? '自动旋转（选中节点时已暂停，点击恢复）'
                            : config.globeAutoRotate
                              ? '自动旋转：已开启（点击暂停）'
                              : '自动旋转：已关闭（点击开启）'
                      }
                      aria-label="自动旋转"
                      disabled={flat}
                      aria-pressed={config.globeAutoRotate && !focus && !flat}
                      onClick={() => {
                        clearSelection()
                        onChange({ globeAutoRotate: Boolean(focus) || !config.globeAutoRotate })
                      }}
                    >
                      <RefreshCw size={15} className={config.globeAutoRotate && !focus && !flat ? 'spin-slow' : ''} />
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
          ) : hover?.beacon && (
            <div ref={tooltip} className="hud globe-tooltip">
              <strong className="geo-label">{flag(hover.beacon.node.country)} {hover.beacon.node.name}</strong>
              <small className="geo-label">{formatGeoLocation(hover.beacon.geo.city, hover.beacon.node.country)}</small>
              {config.showAsnLabels && <small className="tooltip-asn">{hover.beacon.asn || 'ASN 未知'}</small>}
              <small>{
                !focus
                  ? '点击展开连线'
                  : String(hover.beacon.node.id) === focus
                    ? '点击收起连线'
                    : String(hover.beacon.node.id) === activePeer
                      ? '点击返回单点扇出'
                      : '点击查看两点直连'
              }</small>
            </div>
          )}
          <div className="stage-bottom" ref={stageBottom}>
            {(empty || error || !ready || syncState) && (
              <div className="hud mesh-notice">
                <span role="status">
                  {syncState ||
                    error ||
                    (!ready
                      ? '正在读取互测数据…'
                      : admin && meshPausedReason === 'manual'
                        ? '本主题互测已手动暂停'
                        : admin
                          ? '已识别管理员 · 等待节点上报互测结果（约 15–60 秒）'
                          : '暂未配置节点间直连探针')}
                </span>
                {admin && empty && !syncState && !error && meshPausedReason === 'manual' && onResumeMesh && (
                  <button className="control mesh-notice-action" onClick={onResumeMesh}>立即恢复</button>
                )}
                {admin && empty && !syncState && !error && meshPausedReason !== 'manual' && onOpenStudio && (
                  <button className="control mesh-notice-action" onClick={onOpenStudio}>互测设置</button>
                )}
                {onDismissSync && (
                  <button className="icon-button" aria-label="关闭同步提示" onClick={onDismissSync}><X size={14} /></button>
                )}
              </div>
            )}
            {!matrix && (
              <div className="stage-foot">
                <div className={selected ? 'hud map-legend pin-banner' : 'hud map-legend'}>
                  {selected ? (
                    <>
                      <span role="status" title={peer ? `${selected.name} ⇄ ${peer.name}` : selected.name}>
                        {peer
                          ? `两点直连 · ${selected.name} ⇄ ${peer.name}`
                          : `已选中 · ${selected.name} · 再点另一节点看两点直连`}
                      </span>
                      <button className="icon-button" aria-label="清除节点选择" onClick={clearSelection}><X size={14} /></button>
                    </>
                  ) : (
                    <span><i className="legend-node" aria-hidden="true" />发光节点 · 点击展开连线</span>
                  )}
                </div>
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
      </div>
      {selected && (
        <div className="globe-inspector">
          {peer ? (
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
              clear={clearSelection}
            />
          ) : (
            <aside className="hud peering-card" aria-label="节点直连">
              <header>
                <strong title={selected.name + ' · 对等节点'}>{selected.name} · 对等节点</strong>
                <button className="icon-button" aria-label="解除固定 (Esc)" onClick={clearSelection}>
                  <X size={14} />
                </button>
              </header>
              {config.showAsnLabels && <small>{asnFor(selected, meta[String(selected.id)]).asn || 'ASN 未知'}</small>}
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
                        <span className="peer-identity">
                          <span className="peer-name" title={peer.name}>
                            {link === outgoing ? '→' : '←'} {peer.name}
                          </span>
                          {config.showAsnLabels && <small>{asn || 'ASN 未知'}</small>}
                        </span>
                        <span className={`reading tone-${latencyColor(link.probe.latest, link.probe.loss)}`}>
                          {latencyText(link.probe.latest)}
                          <small>{lossText(link.probe.loss)}</small>
                        </span>
                      </button>
                    ) : (
                      <button key={peer.id} onClick={() => {
                        setPeerId(String(peer.id))
                        clearHover()
                      }}>
                        <span className="peer-identity">
                          <span className="peer-name" title={peer.name}>→ {peer.name}</span>
                          {config.showAsnLabels && <small>{asn || 'ASN 未知'}</small>}
                        </span>
                        <small className="reading">待测</small>
                      </button>
                    )
                  })}
              </div>
              <button className="detail-link" onClick={() => onNode(selected.id)}>
                节点详情 <ArrowUpRight size={12} />
              </button>
            </aside>
          )}
        </div>
      )}
    </>
  )
}
