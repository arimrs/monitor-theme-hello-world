import { readCalibrations, saveCalibration, trafficForecast, type Calibration } from './lib/traffic'
import { BackToTop, exportSnapshot } from './components/FleetTools'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import {
  Activity,
  ArrowUpRight,
  CircleAlert,
  Globe2,
  Grid2X2,
  Download,
  Columns3,
  List,
  Monitor,
  Moon,
  Radio,
  Search,
  SlidersHorizontal,
  Sun,
  Wrench,
} from 'lucide-react'
import { useMonitor } from './lib/api'
import { accentColors } from './lib/accents'
import { adminNodes, resumeMeshTasks } from './lib/admin'
import { meshSyncSignature, runAdminAutoSync } from './lib/autoSync'
import {
  cacheSiteMode,
  defaults,
  fields,
  localPrefs,
  jsonObject,
  parseMeshSuspension,
  resolveTone,
  saveConfig,
  billingVisibility,
  displayConfig,
  saveLocal,
  selectConfig,
} from './lib/config'
import { parseCardLatencyRules } from './lib/cardLatency'
import { readPageRoute, siteBase } from './lib/routes'
import { asnFor, buildFleetTopology, buildMeshPairs, meshStats, meanLatency, useMeshData } from './lib/mesh'
import { financeTotals, nodeFinance, ratesFrom } from './lib/finance'
import { formatGeoLocation, readMeta } from './lib/geo'
import { amount, byGroup, groups, str, visitorNode, UNGROUPED, type Group } from './lib/protocol'
import { buildRouteMap } from './lib/routing'
import type { Config, Id, Node, ThemeMode } from './lib/types'
import { AmbientBackdrop } from './components/AmbientBackdrop'
import { BackhaulSection } from './components/BackhaulSection'
import { HeroTelemetryDeck } from './components/HeroTelemetryDeck'
import { useTrafficLedger } from './lib/useTrafficLedger'
import { parseTrafficLedger, summarizeFleetTraffic, applyCalibratedTrafficToLedger } from './lib/trafficLedger'
import { GlobeCanvas } from './components/GlobeCanvas'
import { NodeDetail } from './components/NodeDetail'
import { EmptyNodes, loadPercent, memoryPercent, NodeCard, NodeTable, sortOptions } from './components/NodeList'
import { Drawer, Glass, Modes, SectionHeading } from './components/UI'

const ThemeStudioModal = lazy(() =>
  import('./components/ThemeStudioModal').then(({ ThemeStudioModal }) => ({ default: ThemeStudioModal })),
)
const CompareDrawer = lazy(() =>
  import('./components/CompareDrawer').then(({ CompareDrawer }) => ({ default: CompareDrawer })),
)
const TrafficCalibration = lazy(() =>
  import('./components/TrafficCalibrateModal').then(({ TrafficCalibration }) => ({ default: TrafficCalibration })),
)
const sortKey = 'hello-world:sort'
const themeModes: { value: ThemeMode; label: string; icon: typeof Moon }[] = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '自动', icon: Monitor },
  { value: 'beijing', label: '北京时间', icon: Globe2 },
]
const titleFor = (group: Group) => (group === null ? '全部节点' : group === UNGROUPED ? '未分组' : group)
const currentRoute = () => readPageRoute(location.pathname, location.search)

function useTone(mode: ThemeMode) {
  const [tone, setTone] = useState(() => resolveTone(mode, matchMedia('(prefers-color-scheme: light)').matches))
  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)')
    const sync = () => {
      const next = resolveTone(mode, media.matches)
      setTone(next)
      document.documentElement.dataset.tone = next
    }
    sync()
    const timer = mode === 'beijing' ? setInterval(sync, 15_000) : undefined
    media.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      media.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [mode])
  return tone
}

function QuickDock({
  config,
  tone,
  admin,
  onChange,
  onStudio,
}: {
  config: Config
  tone: 'light' | 'dark'
  admin: boolean
  onChange: (patch: Partial<Config>) => void
  onStudio: () => void
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('.quick-dock'))) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className="quick-dock">
      <div className="quick-tone" aria-label="即时切换亮暗色调">
        {themeModes.slice(0, 3).map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            className="icon-button"
            aria-label={label}
            title={label}
            aria-pressed={config.themeMode === value}
            onClick={() => onChange({ themeMode: value })}
          >
            <Icon size={16} />
          </button>
        ))}
      </div>
      <button
        className="icon-button quick-mobile"
        title="切换亮暗色调"
        aria-label="切换亮暗色调"
        onClick={() => onChange({ themeMode: tone === 'dark' ? 'light' : 'dark' })}
      >
        {tone === 'dark' ? <Moon size={17} /> : <Sun size={17} />}
      </button>
      <button
        className="icon-button quick-toggle"
        aria-expanded={open}
        aria-label="地球与光栅快捷设置"
        title="地球与光栅"
        onClick={() => setOpen((value) => !value)}
      >
        <Globe2 size={17} />
      </button>
      <button
        className="studio-button"
        onClick={() => {
          setOpen(false)
          onStudio()
        }}
      >
        <SlidersHorizontal size={16} />
        <span>主题工坊</span>
      </button>
      <a className="control admin-entry" data-admin={admin ? 'true' : 'false'} href="/admin/" title={admin ? '已识别管理员会话 · 进入后台' : '登录后台'}>
        {admin ? <span className="signal-dot" style={{ color: 'var(--green)' }} aria-hidden="true" /> : <Wrench size={15} />}
        <span>{admin ? '进入后台' : '登录'}</span>
      </a>
      {open && (
        <Glass className="quick-menu">
          <div className="input-label">地球模式</div>
          <Modes value={config.globeMode} onChange={(globeMode) => onChange({ globeMode })} />
          <label className="setting">
            <span className="input-label">
              全局光栅 <b>{config.rasterOverlayIntensity}%</b>
            </span>
            <input
              type="range"
              min="0"
              max="100"
              value={config.rasterOverlayIntensity}
              onChange={(event) => onChange({ rasterOverlayIntensity: Number(event.target.value) })}
            />
          </label>
          <label className="setting">
            <span className="input-label">
              玻璃模糊 <b>{config.glassBlur}px</b>
            </span>
            <input
              type="range"
              min="4"
              max="36"
              value={config.glassBlur}
              onChange={(event) => onChange({ glassBlur: Number(event.target.value) })}
            />
          </label>
          <button
            className="control"
            aria-pressed={config.themeMode === 'beijing'}
            onClick={() => onChange({ themeMode: 'beijing' })}
          >
            按北京时间切换
          </button>
        </Glass>
      )}
    </div>
  )
}

function AppHeader({
  config,
  tone,
  admin,
  onChange,
  onStudio,
  onNavigate,
  page,
  active,
  hasBackhaul,
  siteName,
}: {
  config: Config
  tone: 'light' | 'dark'
  admin: boolean
  onChange: (patch: Partial<Config>) => void
  onStudio: () => void
  onNavigate: (hash?: string) => void
  page: ReturnType<typeof readPageRoute>['page']
  active: string
  hasBackhaul: boolean
  siteName: string
}) {
  const jump = (hash: string) => onNavigate(hash)
  return (
    <header className="app-header liquid-lens">
      <div className="header-inner">
        <a
          className="brand"
          href={siteBase}
          aria-label={siteName + ' 首页'}
          onClick={(event) => {
            if (!event.metaKey && !event.ctrlKey) {
              event.preventDefault()
              jump('#overview')
            }
          }}
        >
          <img src={siteBase + 'favicon.svg'} alt="" width="35" height="35" />
          <span>{siteName}</span>
        </a>
        <nav aria-label="主导航" className="main-nav">
          <a
            className={page === 'fleet' && active === '#overview' ? 'current' : ''}
            href={siteBase + '#overview'}
            onClick={(event) => {
              event.preventDefault()
              jump('#overview')
            }}
          >
            <Activity size={15} /> 总览
          </a>
          <a
            className={page === 'fleet' && active === '#fleet' ? 'current' : ''}
            href={siteBase + '#fleet'}
            onClick={(event) => {
              event.preventDefault()
              jump('#fleet')
            }}
          >
            <Grid2X2 size={14} /> 节点
          </a>
          {hasBackhaul && (
            <a
              className={page === 'fleet' && active === '#backhaul' ? 'current' : ''}
              href={siteBase + '#backhaul'}
              onClick={(event) => {
                event.preventDefault()
                jump('#backhaul')
              }}
            >
              <Radio size={15} /> 回程
            </a>
          )}
        </nav>
        <QuickDock config={config} tone={tone} admin={admin} onChange={onChange} onStudio={onStudio} />
      </div>
    </header>
  )
}

export function App() {
  const raw = useMonitor()
  const [preview, setPreview] = useState(readCalibrations)
  const admin = raw.admin
  useEffect(() => {
    if (raw.me.public_page === false && !admin) location.href = '/admin/'
  }, [raw.me.public_page, admin])
  const nodes = useMemo(
    () =>
      admin
        ? raw.nodes
        : raw.nodes.map((rawNode) => {
            const node = visitorNode(rawNode)
            if (!Object.hasOwn(preview, node.id)) return node
            const patch = preview[String(node.id)]
            if (!patch) return node
            const result = { ...node, ...patch, simulatedTraffic: true }
            return { ...result, month_used: trafficForecast(result).used }
          }),
    [admin, raw.nodes, preview],
  )
  const monitor = { ...raw, nodes }
  const nodesRef = useRef(nodes)
  nodesRef.current = nodes
  const [calibrate, setCalibrate] = useState<string>()
  const calibrating = nodes.find((n) => String(n.id) === calibrate)
  const [compare, setCompare] = useState(false),
    [selected, setSelected] = useState<string[]>([])
  const ids = selected.filter((id) => nodes.some((n) => String(n.id) === id))
  const toggleCompare = useCallback(
    (id: string) => {
      setSelected((current) => {
        const live = current.filter((id) => nodes.some((n) => String(n.id) === id))
        return live.includes(id) ? live.filter((n) => n !== id) : live.length < 4 ? [...live, id] : live
      })
    },
    [nodes],
  )
  const onPreview = (id: string, patch: Calibration | null) => setPreview(saveCalibration(id, patch))
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.key === '/' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !document.querySelector('dialog[open]') &&
        !(event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]'))
      ) {
        const input = document.querySelector<HTMLInputElement>('input[type=search]')
        if (input) {
          event.preventDefault()
          input.focus()
          input.scrollIntoView({ block: 'center' })
        }
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  const [siteChange, setSiteChange] = useState<Partial<Config>>({})
  const [prefs, setPrefs] = useState(localPrefs)
  const [draft, setDraft] = useState<Partial<Config>>({})
  const [studio, setStudio] = useState(false)
  const [route, setRoute] = useState(currentRoute)
  const [active, setActive] = useState(location.hash || '#overview')
  const [drawer, setDrawer] = useState<string | null>(null)
  const [group, setGroup] = useState<Group>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(() => {
    try {
      return localStorage.getItem(sortKey) || 'hub'
    } catch {
      return 'hub'
    }
  })
  const [refresh, setRefresh] = useState(0)
  const [syncing, setSyncing] = useState(0)
  const [syncFailed, setSyncFailed] = useState(false)
  const [resumingMesh, setResumingMesh] = useState(false)
  const syncState = syncing > 0 || resumingMesh ? '正在自动同步 ASN 与节点互测…' :
    syncFailed ? '自动同步未完成，请在主题工坊检查互测状态。' : undefined
  const syncedSignature = useRef<string | undefined>(undefined)
  const activeSync = useRef<Promise<void> | undefined>(undefined)
  const siteConfig = useMemo(
    () => ({ ...(monitor.initial.site ?? monitor.initial.config), ...siteChange }),
    [monitor.initial, siteChange],
  )
  const config = useMemo(
    () => displayConfig(siteConfig, prefs, draft, admin),
    [siteConfig, prefs, draft, admin],
  )
  const visibility = billingVisibility(siteConfig, admin)
  const { canShowFinance, canShowExpiry } = visibility
  const availableSorts = sortOptions.filter(([key]) =>
    key === 'value' ? canShowFinance : key === 'expiry' ? canShowExpiry : true,
  )
  const activeSort = availableSorts.some(([key]) => key === sort) ? sort : 'hub'
  const accounting = useTrafficLedger(
    (!admin ? prefs.trafficLedgerJson : undefined) ??
      siteChange.trafficLedgerJson ??
      monitor.initial.site?.trafficLedgerJson ??
      '{}',
    raw.nodes,
    monitor.loaded,
    admin,
  )
  const displayLedger = useMemo(
    () =>
      admin
        ? accounting.ledger
        : Object.entries(preview).reduce(
            (book, [id, patch]) => applyCalibratedTrafficToLedger(book, id, patch),
            accounting.ledger,
          ),
    [accounting.ledger, preview, admin],
  )
  const tone = useTone(config.themeMode)
  const accent = /^#[\da-f]{6}$/i.test(config.customAccentHex)
    ? config.customAccentHex
    : tone === 'light' && config.accentPreset === 'glacier'
      ? '#0284c7'
      : accentColors[config.accentPreset] || accentColors.glacier
  const meta = useMemo(() => readMeta(config.nodeMetaJson), [config.nodeMetaJson])
  const syncMeta = useMemo(() => readMeta(siteConfig.nodeMetaJson), [siteConfig.nodeMetaJson])
  const syncSettings = useRef(siteConfig)
  useEffect(() => {
    syncSettings.current = siteConfig
  }, [siteConfig])
  const syncSignature =
    admin && monitor.loaded && monitor.initial.site && (nodes.length || siteConfig.meshSuspendedJson !== '{}')
      ? meshSyncSignature(nodes, siteConfig.meshProbePort, syncMeta, siteConfig.meshSuspendedJson)
      : undefined
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])
  const acceptSitePatch = useCallback((patch: Partial<Config>) => {
    setSiteChange((current) => ({ ...current, ...patch }))
    setPrefs((current) => {
      const keys = Object.keys(patch) as (keyof Config)[]
      if (!keys.some((key) => Object.hasOwn(current, key))) return current
      const next = { ...current }
      for (const key of keys) delete next[key]
      try {
        saveLocal(next)
      } catch {
        /* The Hub settings have already been saved. */
      }
      return next
    })
  }, [])
  useEffect(() => {
    if (syncedSignature.current === syncSignature) return
    syncedSignature.current = undefined
    if (!syncSignature) return
    let cancelled = false
    let attempts = 0
    let timer: ReturnType<typeof setTimeout>
    const sync = async () => {
      await activeSync.current
      if (cancelled) return
      attempts++
      const { nodeMetaJson, meshProbePort, meshProbeMappingJson, meshSuspendedJson } = syncSettings.current
      const retry = () => {
        if (cancelled) return
        if (attempts < 3) timer = setTimeout(sync, attempts * 5_000)
        else setSyncFailed(true)
      }
      setSyncing((count) => count + 1)
      activeSync.current = runAdminAutoSync(readMeta(nodeMetaJson), meshProbePort, jsonObject(meshProbeMappingJson), meshSuspendedJson)
        .then((result) => {
          if (!cancelled && !result.failures?.length) {
            syncedSignature.current = result.configPatch?.meshSuspendedJson === undefined ? syncSignature :
              meshSyncSignature(nodesRef.current, meshProbePort, readMeta(nodeMetaJson), result.configPatch.meshSuspendedJson)
            setSyncFailed(false)
          }
          if (result.configPatch) acceptSitePatch(result.configPatch)
          if (result.meshCreated > 0 || result.meshApplied > 0) setRefresh((value) => value + 1)
          if (result.failures?.length) retry()
        })
        .catch(retry)
        .finally(() => {
          activeSync.current = undefined
          setSyncing((count) => count - 1)
        })
    }
    void sync()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [syncSignature, acceptSitePatch])
  const rates = useMemo(() => ratesFrom(config.exchangeRatesJson), [config.exchangeRatesJson])
  const suspension = useMemo(() => parseMeshSuspension(siteConfig.meshSuspendedJson), [siteConfig.meshSuspendedJson])
  const meshPausedReason = suspension?.paused ? suspension.reason : undefined
  const handleResumeMesh = useCallback(async () => {
    if (!admin || resumingMesh) return
    setResumingMesh(true)
    setSyncFailed(false)
    try {
      const fleet = await adminNodes()
      const result = await resumeMeshTasks(
        fleet,
        siteConfig.meshProbePort,
        readMeta(siteConfig.nodeMetaJson),
        jsonObject(siteConfig.meshProbeMappingJson),
        siteConfig.meshSuspendedJson,
      )
      if (result.configPatch) acceptSitePatch(result.configPatch)
      setRefresh((value) => value + 1)
      if (result.failures.length) setSyncFailed(true)
    } catch {
      setSyncFailed(true)
    } finally {
      setResumingMesh(false)
    }
  }, [admin, resumingMesh, siteConfig, acceptSitePatch])
  const { probes, error: meshError } = useMeshData(monitor.nodes, config.meshRefreshSec, refresh)
  const { links, geography } = useMemo(
    () => buildFleetTopology(monitor.nodes, probes, meta, config.cityRulesText, config.meshProbeMappingJson),
    [monitor.nodes, probes, meta, config.cityRulesText, config.meshProbeMappingJson],
  )
  const locations = useMemo(() => new Map(monitor.nodes.map((node) => {
    const id = String(node.id)
    return [id, formatGeoLocation(geography.get(id)?.city ?? meta[id]?.city, node.country)]
  })), [monitor.nodes, geography, meta])
  const routes = useMemo(
    () => buildRouteMap(links, meta, config.routeHopsJson),
    [links, meta, config.routeHopsJson],
  )
  const filters = groups([
    ...monitor.nodes,
    ...Object.values(displayLedger.nodes).filter((entry) => entry.retired),
  ])
  const groupSelection = filters.includes(group) ? group : null
  const groupName = titleFor(groupSelection)
  const grouped = useMemo(() => byGroup(nodes, groupSelection), [nodes, groupSelection])
  const scopedLinks = useMemo(() => {
    if (groupSelection === null) return links
    const groupedIds = new Set(grouped.map((node) => String(node.id)))
    return links.filter(({ source, target }) => groupedIds.has(String(source.id)) && groupedIds.has(String(target.id)))
  }, [groupSelection, grouped, links])
  // An empty snapshot cannot distinguish an outage from deletion of the last node.
  // Keep the last observed counters visible until a nonempty snapshot reconciles membership.
  const scopedTrafficNodes = nodes.length
    ? grouped
    : byGroup(
        Object.entries(displayLedger.nodes)
          .filter(([, entry]) => !entry.retired)
          .map(([id, entry]) => ({
            id,
            name: entry.name,
            group: entry.group,
            online: false,
            metrics: null,
          })),
        groupSelection,
      )
  // Remaining value needs the dates even when only prices are public.
  // Keep the calculation inputs separate from visitor nodes and local drafts.
  const billingNodes = canShowFinance || canShowExpiry ? raw.nodes : nodes
  const billingMeta = admin ? meta : canShowFinance || canShowExpiry ? syncMeta : meta
  const ledger = useMemo(
    () =>
      new Map(
        billingNodes.map((node) => [
          String(node.id),
          nodeFinance(node, billingMeta[String(node.id)], rates, config.baseCurrency),
        ]),
      ),
    [billingNodes, billingMeta, rates, config.baseCurrency],
  )
  const mapping = useMemo(() => jsonObject(config.meshProbeMappingJson), [config.meshProbeMappingJson])
  const cardRules = useMemo(() => parseCardLatencyRules(config.cardLatencyRulesText), [config.cardLatencyRulesText])
  const fleetData = { nodes, meta, ledger, probes, links, mapping, ...visibility }
  const visible = grouped.filter((node) => {
    const item = meta[String(node.id)]
    const peer = asnFor(node, item)
    const text = [
      node.name,
      str(node.group),
      str(node.country),
      str(node.os),
      str(node.public_remark),
      peer.asn,
      peer.org,
      locations.get(String(node.id)),
    ]
      .filter(Boolean)
      .join(' ')
    return text.toLowerCase().includes(query.trim().toLowerCase())
  })
  const sortValue = (node: Node): number | null => {
    switch (activeSort) {
      case 'cpu':
        return loadPercent(node)
      case 'memory':
        return memoryPercent(node)
      case 'speed':
        return node.metrics ? amount(node.metrics.net_rx) + amount(node.metrics.net_tx) : null
      case 'value':
        return ledger.get(String(node.id))?.baseRemaining ?? null
      case 'expiry':
        return ledger.get(String(node.id))?.days ?? null
      case 'latency':
        return meanLatency(probes.get(String(node.id)))
      default:
        return null
    }
  }
  if (activeSort !== 'hub') {
    const ascending = activeSort === 'expiry' || activeSort === 'latency'
    visible.sort((a, b) => {
      const x = sortValue(a),
        y = sortValue(b)
      if (x === null || y === null) return Number(x === null) - Number(y === null)
      return ascending ? x - y : y - x
    })
  }

  useEffect(() => {
    const pop = () => {
      setRoute(currentRoute())
      setDrawer(null)
      setActive(location.hash || '#overview')
    }
    window.addEventListener('popstate', pop)
    window.addEventListener('hashchange', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      window.removeEventListener('hashchange', pop)
    }
  }, [])
  useEffect(() => {
    if (route.page !== 'fleet') return
    const sections = ['backhaul', 'fleet', 'overview'].flatMap((id) => {
      const anchor = document.getElementById(id)
      return anchor ? [{ id, section: anchor.closest('section') ?? anchor }] : []
    })
    const header = document.querySelector('.app-header')
    let observer: IntersectionObserver | undefined
    const observe = () => {
      observer?.disconnect()
      const line = Math.min(innerHeight - 1, Math.max((header?.clientHeight ?? 0) + 24, Math.round(innerHeight * 0.3)))
      const update = () => {
        const current = sections.find(({ section }) => section.getBoundingClientRect().top <= line)
        setActive('#' + (current?.id ?? 'overview'))
      }
      observer = new IntersectionObserver(update, {
        rootMargin: `${-line}px 0px ${line + 1 - innerHeight}px 0px`,
      })
      sections.forEach(({ section }) => observer?.observe(section))
      update()
    }
    observe()
    window.addEventListener('resize', observe)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', observe)
    }
  }, [route.page, config.showBackhaulSection])
  useEffect(() => {
    const node = route.id !== null ? monitor.nodes.find((node) => String(node.id) === route.id) : undefined
    const site = str(monitor.me.site_name)
    document.title = [node?.name, site, 'Hello World'].filter(Boolean).join(' · ')
  }, [route, monitor.me.site_name, monitor.nodes])

  const goTo = useCallback((path: string, hash = '') => {
    if (location.pathname + location.search + location.hash !== path) history.pushState({}, '', path)
    setDrawer(null)
    setRoute(currentRoute())
    setActive(hash || '#overview')
    requestAnimationFrame(() => {
      const target = hash && hash !== '#overview' ? document.getElementById(hash.slice(1)) : null
      if (target)
        target.scrollIntoView({
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
          block: 'start',
        })
      else window.scrollTo(0, 0)
    })
  }, [])
  const navigate = (id: string | null, hash = '') =>
    goTo(id !== null ? siteBase + 'node/' + encodeURIComponent(id) : siteBase + hash, hash)
  const quickChange = useCallback((patch: Partial<Config>) => {
    setPrefs((current) => {
      const next = { ...current, ...selectConfig(patch, 'local') }
      try {
        saveLocal(next)
      } catch {
        /* Still apply the preference for this session. */
      }
      return next
    })
  }, [])
  const changeDraft = (patch: Partial<Config>) =>
    setDraft((current) => ({ ...current, ...patch }))
  const closeStudio = () => {
    setStudio(false)
    setDraft({})
  }
  const save = async () => {
    if (draft.customAccentHex && !/^#[\da-f]{6}$/i.test(draft.customAccentHex))
      throw new Error('强调色请填写 # 开头的六位十六进制值')
    for (const key of [
      'nodeMetaJson',
      'meshProbeMappingJson',
      'exchangeRatesJson',
      'routeHopsJson',
      'trafficLedgerJson',
    ] as const) {
      if (draft[key] === undefined) continue
      try {
        const value = JSON.parse(draft[key])
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
      } catch {
        throw new Error(`${fields.find((field) => field.key === key)?.label}需要是有效的 JSON 对象`)
      }
    }
    const patch = {
      ...draft,
      ...(draft.nodeMetaJson === undefined
        ? {}
        : { nodeMetaJson: JSON.stringify(readMeta(draft.nodeMetaJson), null, 2) }),
    }
    if (patch.trafficLedgerJson !== undefined) {
      const edited = parseTrafficLedger(patch.trafficLedgerJson)
      const latest = {
        ...accounting.ledger,
        baselineRx: edited.baselineRx,
        baselineTx: edited.baselineTx,
        nodes: Object.fromEntries(
          Object.entries(accounting.ledger.nodes).filter(([id, e]) => !e.retired || !!edited.nodes[id]),
        ),
      }
      patch.trafficLedgerJson = JSON.stringify(latest)
    }
    if (admin) {
      await saveConfig(patch)
      if (patch.themeMode !== undefined) cacheSiteMode({ themeMode: patch.themeMode })
      acceptSitePatch(patch)
    } else {
      const next = selectConfig({ ...prefs, ...patch }, 'local')
      saveLocal(next)
      setPrefs(next)
    }
    if (patch.trafficLedgerJson !== undefined) accounting.commit(parseTrafficLedger(patch.trafficLedgerJson))
    setDraft({})
  }

  const saveHops = async (routeHopsJson: string) => {
    if (admin) acceptSitePatch(await saveConfig({ routeHopsJson }))
    else quickChange({ routeHopsJson })
  }
  const activeNode = monitor.nodes.find((node) => String(node.id) === route.id)
  const drawerNode = monitor.nodes.find((node) => String(node.id) === drawer)
  const detailProps = (node: Node) => ({
    node,
    nodes: monitor.nodes,
    meta,
    finance: ledger.get(String(node.id))!,
    location: locations.get(String(node.id)),
    ...visibility,
    config,
    probes,
    links,
    routes,
    tone,
    onCalibrate: () => setCalibrate(String(node.id)),
    onSaveHops: saveHops,
    historyDays: monitor.me.history_days,
    refresh,
  })
  const openNode = useCallback((id: Id) => setDrawer(String(id)), [])
  const openNodeRecord = useCallback((node: Node) => openNode(node.id), [openNode])
  const style = {
    '--accent': accent,
    '--glass-blur': `${config.glassBlur}px`,
    '--glass-opacity': `${config.glassOpacity}%`,
    '--glass-sat': `${config.glassSaturation}%`,
    '--bg-blur': `${config.bgBlur}px`,
    '--bg-dim': config.bgDim / 100,
    '--raster': config.rasterOverlayIntensity / 100,
  } as CSSProperties
  const siteName = str(monitor.me.site_name).trim() || 'Hello World'

  return (
    <div
      className="app"
      style={style}
      data-glass={config.liquidGlassEnabled ? 'on' : 'off'}
      data-refraction={config.liquidRefraction && config.liquidGlassEnabled ? 'on' : 'off'}
    >
      <AmbientBackdrop config={config} />
      <AppHeader
        config={config}
        tone={tone}
        admin={admin}
        onChange={quickChange}
        onStudio={() => {
          setSyncFailed(false)
          setStudio(true)
        }}
        onNavigate={(hash) => navigate(null, hash)}
        page={route.page}
        active={active}
        siteName={siteName}
        hasBackhaul={config.showBackhaulSection}
      />
      <main className="page" id="overview">
        {monitor.error && (
          <Glass className="notice error-notice" role="alert">
            <CircleAlert size={18} />
            <div>{monitor.error}</div>
          </Glass>
        )}
        {route.page === 'node' ? (
          activeNode ? (
            <NodeDetail key={route.id} {...detailProps(activeNode)} showPing={route.ping} onBack={() => navigate(null)} />
          ) : (
            <Glass className="empty-state">
              <Globe2 size={25} />
              <strong>{monitor.loaded ? '找不到此节点' : '正在加载节点'}</strong>
              <button className="control" onClick={() => navigate(null)}>
                返回总览
              </button>
            </Glass>
          )
        ) : (
          <>
            {config.alertEnabled && (config.alertTitle || config.alertContent) && (
              <Glass className="notice">
                <Radio size={19} />
                <div>
                  <strong>{config.alertTitle}</strong>
                  <p>{config.alertContent}</p>
                </div>
              </Glass>
            )}
            <section className={'hero-split' + (config.showGlobe ? '' : ' deck-only')}>
              <HeroTelemetryDeck
                nodes={grouped}
                traffic={summarizeFleetTraffic(displayLedger, scopedTrafficNodes, groupSelection)}
                stats={meshStats(buildMeshPairs(scopedLinks), grouped.length)}
                finance={financeTotals(grouped, meta, rates, config.baseCurrency, ledger)}
                base={config.baseCurrency}
                canShowFinance={config.showFinanceBar && canShowFinance}
                canShowExpiry={config.showFinanceBar && canShowExpiry}
                siteName={siteName}
                group={groupSelection === null ? undefined : groupName}
                connection={monitor.connection}
                loaded={monitor.loaded}
              />
              {config.showGlobe && (
                <GlobeCanvas
                  nodes={monitor.nodes}
                  meta={meta}
                  geography={geography}
                  config={config}
                  links={links}
                  routes={routes}
                  tone={tone}
                  accent={accent}
                  siteName={siteName}
                  admin={admin}
                  meshPausedReason={meshPausedReason}
                  onResumeMesh={meshPausedReason === 'manual' ? handleResumeMesh : undefined}
                  onOpenStudio={() => setStudio(true)}
                  connection={monitor.connection}
                  ready={
                    monitor.loaded && monitor.nodes.every((node) => !node.online || probes.has(String(node.id)))
                  }
                  error={meshError || monitor.error}
                  syncState={syncState}
                  onDismissSync={syncFailed && !syncing ? () => setSyncFailed(false) : undefined}
                  onChange={quickChange}
                  onNode={openNode}
                />
              )}
            </section>
            <section className="dashboard-section fleet" aria-labelledby="fleet">
              <SectionHeading
                id="fleet"
                count={visible.length}
                title="节点"
                aside={
                  <div className="fleet-controls">
                    <button className="control" onClick={() => setCompare(true)}>
                      <Columns3 size={15} />
                      对比{ids.length ? ' · ' + ids.length : ''}
                    </button>
                    <button
                      className="control"
                      title="导出 JSON 快照"
                      aria-label="导出 JSON 快照"
                      onClick={() => exportSnapshot(fleetData)}
                    >
                      <Download size={15} />
                    </button>
                    <label className="search">
                      <Search size={16} />
                      <input
                        type="search"
                        aria-label="搜索节点"
                        value={query}
                        placeholder="搜索节点…"
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </label>
                    <select
                      className="control"
                      aria-label="节点排序"
                      value={activeSort}
                      onChange={(event) => {
                        setSort(event.target.value)
                        try {
                          localStorage.setItem(sortKey, event.target.value)
                        } catch {
                          /* Optional preference. */
                        }
                      }}
                    >
                      {availableSorts.map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <div className="segmented view-toggle" aria-label="节点视图">
                      <button
                        title="卡片视图"
                        aria-label="卡片视图"
                        aria-pressed={config.defaultViewMode === 'card'}
                        onClick={() => quickChange({ defaultViewMode: 'card' })}
                      >
                        <Grid2X2 size={16} />
                      </button>
                      <button
                        title="表格视图"
                        aria-label="表格视图"
                        aria-pressed={config.defaultViewMode === 'table'}
                        onClick={() => quickChange({ defaultViewMode: 'table' })}
                      >
                        <List size={17} />
                      </button>
                    </div>
                  </div>
                }
              />
              {filters.length > 0 && (
                <div className="section-tabs group-tabs scroll-x" aria-label="节点分组">
                  {filters.map((group) => (
                    <button
                      key={group === null ? 'all' : group === UNGROUPED ? 'none' : `group:${group}`}
                      aria-pressed={groupSelection === group}
                      onClick={() => setGroup(group)}
                    >
                      {titleFor(group)}
                    </button>
                  ))}
                </div>
              )}
              {!visible.length ? (
                <EmptyNodes loaded={monitor.loaded} filtered={Boolean(query || groupSelection !== null)} />
              ) : config.defaultViewMode === 'table' ? (
                <NodeTable nodes={visible} meta={meta} locations={locations} finance={ledger} probes={probes} onOpen={openNodeRecord} {...visibility} />
              ) : (
                <div className="node-grid" data-density={config.cardDensity}>
                  {visible.map((node) => {
                    const id = String(node.id)
                    return (
                      <NodeCard
                        {...visibility}
                        location={locations.get(id)}
                        key={id}
                        node={node}
                        meta={meta[id]}
                        rules={cardRules}
                        nodes={nodes}
                        mapping={mapping}
                        compared={ids.includes(id)}
                        compareDisabled={ids.length >= 4}
                        toggleCompare={toggleCompare}
                        data={ledger.get(id)!}
                        probes={probes.get(id)}
                        onOpen={openNode}
                      />
                    )
                  })}
                </div>
              )}
            </section>
            {config.showBackhaulSection && (
              <BackhaulSection
                nodes={grouped}
                peers={monitor.nodes}
                meta={meta}
                probes={probes}
                mappingText={config.meshProbeMappingJson}
                days={monitor.me.history_days}
                tone={tone}
                refresh={refresh}
                onNode={openNodeRecord}
              />
            )}
          </>
        )}
      </main>
      <footer className="app-footer">
        <span>
          <img src={siteBase + 'favicon.svg'} alt="" /> Hello World
        </span>
        {config.footerText && <p>{config.footerText}</p>}
        {import.meta.env.BASE_URL === '/' && (
          <a href="/admin">
            管理面板 <ArrowUpRight size={14} />
          </a>
        )}
      </footer>
      {drawerNode && (
        <Drawer title="节点详情" close={() => setDrawer(null)} className="node-drawer">
          <div className="drawer-content">
            <NodeDetail
              key={drawerNode.id}
              {...detailProps(drawerNode)}
              quick
              onPage={() => navigate(String(drawerNode.id))}
            />
          </div>
        </Drawer>
      )}
      <Suspense fallback={null}>
        {studio && (
          <ThemeStudioModal
            config={{ ...config, trafficLedgerJson: draft.trafficLedgerJson ?? JSON.stringify(accounting.ledger) }}
            nodes={monitor.nodes}
            admin={admin}
            close={closeStudio}
            patch={changeDraft}
            save={save}
            reset={() => {
              const values = selectConfig(defaults, admin ? 'site' : 'local')
              delete values.meshSuspendedJson
              setDraft(values)
            }}
            acceptSitePatch={(patch, keepPaused) => {
              if (keepPaused && patch.meshSuspendedJson) {
                syncedSignature.current = meshSyncSignature(nodes, siteConfig.meshProbePort, syncMeta, patch.meshSuspendedJson)
              }
              acceptSitePatch(patch)
            }}
            meshMapping={siteConfig.meshProbeMappingJson}
            onCalibrate={setCalibrate}
            refreshMesh={() => setRefresh((value) => value + 1)}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {compare && (
          <CompareDrawer data={fleetData} ids={ids} toggle={toggleCompare} close={() => setCompare(false)} />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {calibrating && (
          <Drawer title="流量校准" close={() => setCalibrate(undefined)}>
            <div className="drawer-content">
              <TrafficCalibration
                key={calibrating.id}
                node={calibrating}
                admin={admin}
                onCalibrated={accounting.calibrate}
                onPreview={onPreview}
                refreshNodes={monitor.refreshNodes}
              />
            </div>
          </Drawer>
        )}
      </Suspense>
      <BackToTop />
    </div>
  )
}
