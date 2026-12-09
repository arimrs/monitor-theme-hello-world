export type Id = string | number
export type Scalar = string | number | boolean
export type GlobeMode = 'raster-globe' | 'liquid-globe' | 'nebula-globe' | 'raster-flat'
export type ThemeMode = 'system' | 'beijing' | 'light' | 'dark'
export type Carrier = 'ct' | 'cu' | 'cm'
export type Config = {
  themeMode: ThemeMode
  accentPreset: string
  customAccentHex: string
  defaultViewMode: 'card' | 'table'
  cardDensity: string
  liquidGlassEnabled: boolean
  glassBlur: number
  glassOpacity: number
  glassSaturation: number
  liquidRefraction: boolean
  rasterOverlayIntensity: number
  bgType: string
  auroraPreset: string
  bgImageUrl: string
  bgVideoUrl: string
  bgBlur: number
  bgDim: number
  showGlobe: boolean
  globeMode: GlobeMode
  globeAutoRotate: boolean
  showMeshArcs: boolean
  showAsnLabels: boolean
  meshRefreshSec: number
  meshProbePort: number
  meshProbeMappingJson: string
  meshSuspendedJson: string
  routeHopsJson: string
  cityRulesText: string
  showFinanceBar: boolean
  publicShowFinance: boolean
  publicShowExpiry: boolean
  baseCurrency: string
  exchangeRatesJson: string
  nodeMetaJson: string
  trafficLedgerJson: string
  showBackhaulSection: boolean
  cardLatencyRulesText: string
  showMeshMatrix: boolean
  alertEnabled: boolean
  alertTitle: string
  alertContent: string
  footerText: string
}
export type BillingVisibility = { canShowFinance: boolean; canShowExpiry: boolean }
export type Metrics = Partial<
  Record<
    | 'cpu'
    | 'cpu_max'
    | 'mem_used'
    | 'mem_total'
    | 'disk_used'
    | 'disk_total'
    | 'swap_used'
    | 'swap_total'
    | 'net_rx'
    | 'net_tx'
    | 'net_rx_max'
    | 'net_tx_max'
    | 'tcp'
    | 'udp'
    | 'procs'
    | 'uptime'
    | 'ts'
    | 'minutes'
    | 'total_rx'
    | 'total_tx'
    | 'month_rx'
    | 'month_tx',
    number
  >
>
export type Node = {
  id: Id
  name: string
  online: boolean
  metrics: Metrics | null
  group?: string
  country?: string
  public_remark?: string
  public?: boolean
  expires_in?: number | null
  expires_at?: string | null
  last_seen_ago?: number | null
  last_seen?: number
  price?: number
  currency?: string
  billing_cycle?: string
  month_start?: string
  month_rx?: number
  month_tx?: number
  month_used?: number
  total_rx?: number
  total_tx?: number
  traffic_reset_day?: number
  simulatedTraffic?: boolean
  traffic_limit?: number
  traffic_mode?: string
  cpu_name?: string
  cpu_cores?: number
  arch?: string
  virt?: string
  os?: string
  kernel?: string
  agent_version?: string
  ipv4?: string
  ipv6?: string
  addresses?: Array<{ family?: string; ip?: string; address?: string; source?: string }>
  ip?: string
  ipv4_pin?: string
  ipv4_auto?: string
  ipv6_pin?: string
  ipv6_auto?: string
}
export type Me = {
  authed?: boolean
  admin?: boolean
  authenticated?: boolean
  logged_in?: boolean
  site_name?: string
  public_page?: boolean
  history_days?: number
}
export type Ping = { task_id: Id; ts: number; latency: number | null; band?: [number, number]; loss?: number }
export type History = {
  step?: number
  metrics: Metrics[]
  ping: Ping[]
  probes: Record<string, string>
  loss: Record<string, number>
}
export type Geo = { city: string; lat: number; lng: number }
export type NodeMeta = {
  city?: string
  lat?: number
  lng?: number
  geoSource?: 'manual' | 'ip'
  asn?: string
  asnOrg?: string
  meshPort?: number
  renewDate?: string
  expireDate?: string
  price?: number
  currency?: string
  billingCycle?: string
  routes?: Partial<Record<Carrier, string>>
}
export type MetaMap = Record<string, NodeMeta>
