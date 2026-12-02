import { capitals } from '../data/capitals'
import { jsonObject } from './config'
import type { MeshLink } from './mesh'
import { dateDay, finite, str, validPort } from './protocol'
import { record } from './schema.mjs'
import type { Geo, MetaMap, Node, NodeMeta } from './types'

type Place = [string, number, number]
const cityEntries: [RegExp, Place][] = [
  [/amsterdam|阿姆斯特丹|\bams\b/iu, ['Amsterdam', 52.3676, 4.9041]],
  [/nuremberg|nürnberg|纽伦堡|\bnue\b/iu, ['Nuremberg', 49.4521, 11.0767]],
  [/falkenstein|法尔肯施泰因/iu, ['Falkenstein', 50.4778, 12.3728]],
  [/frankfurt|法兰克福|\bfra\b/iu, ['Frankfurt', 50.1109, 8.6821]],
  [/berlin|柏林|\bber\b/iu, ['Berlin', 52.52, 13.405]],
  [/munich|münchen|慕尼黑|\bmuc\b/iu, ['Munich', 48.137, 11.576]],
  [/london|伦敦|\b(?:lhr|lon)\b/iu, ['London', 51.5074, -0.1278]],
  [/manchester|曼彻斯特/iu, ['Manchester', 53.48, -2.24]],
  [/osaka|大阪|\bkix\b/iu, ['Osaka', 34.694, 135.502]],
  [/tokyo|东京|東京|\btyo\b/iu, ['Tokyo', 35.6762, 139.6503]],
  [/singapore|新加坡|狮城|\bsg\b|🇸🇬/iu, ['Singapore', 1.3521, 103.8198]],
  [/hong[ -]?kong|香港|\bhkg?\b|🇭🇰/iu, ['Hong Kong', 22.3193, 114.1694]],
  [/taipei|台北|臺北|\btpe\b/iu, ['Taipei', 25.033, 121.565]],
  [/kaohsiung|高雄|\bkhh\b/iu, ['Kaohsiung', 22.627, 120.301]],
  [/seoul|首尔|首爾|서울|\bicn\b/iu, ['Seoul', 37.566, 126.978]],
  [/busan|pusan|釜山|부산|\bpus\b/iu, ['Busan', 35.18, 129.076]],
  [/shanghai|上海|\bsha\b/iu, ['Shanghai', 31.23, 121.473]],
  [/beijing|北京|\bpek\b/iu, ['Beijing', 39.904, 116.407]],
  [/shenzhen|深圳|\bszx\b/iu, ['Shenzhen', 22.543, 114.058]],
  [/guangdong|guangzhou|广东|广州/iu, ['Guangzhou', 23.129, 113.264]],
  [/chengdu|成都|\bctu\b/iu, ['Chengdu', 30.573, 104.067]],
  [/oregon|portland|俄勒冈/iu, ['Portland', 45.52, -122.68]],
  [/virginia|ashburn|弗吉尼亚|\biad\b/iu, ['Ashburn', 39.0438, -77.4874]],
  [/los angeles|洛杉矶|美西|\blax\b/iu, ['Los Angeles', 34.0522, -118.2437]],
  [/san jose|圣何塞|\bsjc\b/iu, ['San Jose', 37.3382, -121.8863]],
  [/secaucus|锡考克斯/iu, ['Secaucus', 40.7895, -74.0565]],
  [/newark|纽瓦克|\bewr\b/iu, ['Newark', 40.7895, -74.0565]],
  [/new york|纽约|美东|\bnyc\b/iu, ['New York', 40.7128, -74.0060]],
  [/washington(?:,?\s+d\.?c\.?)?$|华盛顿|\bwst\b/iu, ['Washington, DC', 38.9072, -77.0369]],
  [/seattle|西雅图|\bsea\b/iu, ['Seattle', 47.6062, -122.3321]],
  [/dallas|达拉斯|\bdfw\b/iu, ['Dallas', 32.7767, -96.7970]],
  [/chicago|芝加哥|\bord\b/iu, ['Chicago', 41.8781, -87.6298]],
  [/atlanta|亚特兰大|\batl\b/iu, ['Atlanta', 33.749, -84.388]],
  [/denver|丹佛/iu, ['Denver', 39.739, -104.99]],
  [/phoenix|菲尼克斯|凤凰城|\bphx\b/iu, ['Phoenix', 33.448, -112.074]],
  [/miami|迈阿密|\bmia\b/iu, ['Miami', 25.7617, -80.1918]],
  [/vancouver|温哥华|\byvr\b/iu, ['Vancouver', 49.2827, -123.1207]],
  [/montreal|montréal|蒙特利尔|\byul\b/iu, ['Montreal', 45.5019, -73.5674]],
  [/toronto|多伦多|\byyz\b/iu, ['Toronto', 43.6532, -79.3832]],
  [/paris|巴黎|\bcdg\b/iu, ['Paris', 48.857, 2.352]],
  [/marseille|马赛|\bmrs\b/iu, ['Marseille', 43.2965, 5.3698]],
  [/lyon|里昂|\blys\b/iu, ['Lyon', 45.764, 4.836]],
  [/strasbourg|斯特拉斯堡|\bsxb\b/iu, ['Strasbourg', 48.573, 7.752]],
  [/zurich|zürich|苏黎世|\bzrh\b/iu, ['Zurich', 47.377, 8.542]],
  [/geneva|genève|日内瓦|\bgva\b/iu, ['Geneva', 46.204, 6.143]],
  [/helsinki|赫尔辛基|\bhel\b/iu, ['Helsinki', 60.17, 24.938]],
  [/tampere|坦佩雷|\btmp\b/iu, ['Tampere', 61.498, 23.761]],
  [/warsaw|warszawa|华沙|\bwaw\b/iu, ['Warsaw', 52.23, 21.012]],
  [/poznan|poznań|波兹南|\bpoz\b/iu, ['Poznan', 52.407, 16.925]],
  [/krak[oó]w|克拉科夫|\bkrk\b/iu, ['Krakow', 50.065, 19.945]],
  [/madrid|马德里/iu, ['Madrid', 40.417, -3.704]],
  [/barcelona|巴塞罗那|\bbcn\b/iu, ['Barcelona', 41.387, 2.17]],
  [/milan(?:o)?\b|米兰|\b(?:mil|mxp)\b/iu, ['Milan', 45.464, 9.19]],
  [/\b(?:rome|roma|fco)\b|罗马/iu, ['Rome', 41.903, 12.496]],
  [/stockholm|斯德哥尔摩|\barn\b/iu, ['Stockholm', 59.329, 18.069]],
  [/gothenburg|göteborg|哥德堡/iu, ['Gothenburg', 57.709, 11.975]],
  [/sydney|悉尼|\bsyd\b/iu, ['Sydney', -33.869, 151.209]],
  [/melbourne|墨尔本|\bmel\b/iu, ['Melbourne', -37.814, 144.963]],
  [/perth|珀斯/iu, ['Perth', -31.952, 115.861]],
  [/brisbane|布里斯班|\bbne\b/iu, ['Brisbane', -27.47, 153.026]],
  [/auckland|奥克兰|\bakl\b/iu, ['Auckland', -36.85, 174.76]],
  [/mumbai|bombay|孟买|मुंबई|\bbom\b/iu, ['Mumbai', 19.076, 72.878]],
  [/delhi|德里|दिल्ली/iu, ['Delhi', 28.614, 77.209]],
  [/bengaluru|bangalore|班加罗尔|\bblr\b/iu, ['Bangalore', 12.972, 77.595]],
  [/chennai|madras|金奈|\bmaa\b/iu, ['Chennai', 13.083, 80.271]],
  [/s[ãa]o paulo|圣保罗|\b(?:sao|gru)\b/iu, ['Sao Paulo', -23.55, -46.633]],
  [/rio de janeiro|里约热内卢|\bgig\b/iu, ['Rio de Janeiro', -22.907, -43.173]],
  [/fortaleza|福塔莱萨/iu, ['Fortaleza', -3.732, -38.527]],
  [/bras[ií]lia|巴西利亚|\bbsb\b/iu, ['Brasilia', -15.794, -47.882]],
  [/santiago(?: de chile)?|圣地亚哥|\bscl\b/iu, ['Santiago', -33.449, -70.669]],
  [/buenos aires|布宜诺斯艾利斯|\b(?:bue|eze)\b/iu, ['Buenos Aires', -34.604, -58.382]],
  [/istanbul|İstanbul|伊斯坦布尔|\bist\b/iu, ['Istanbul', 41.008, 28.978]],
  [/ankara|安卡拉|\besb\b/iu, ['Ankara', 39.933, 32.86]],
  [/dubai|迪拜|دبي|\bdxb\b/iu, ['Dubai', 25.204, 55.27]],
  [/abu dhabi|阿布扎比|أبو ظبي|\bauh\b/iu, ['Abu Dhabi', 24.454, 54.377]],
  [/moscow|москва|莫斯科|\b(?:mow|svo)\b/iu, ['Moscow', 55.756, 37.617]],
  [/(?:saint|st\.?) petersburg|санкт-петербург|圣彼得堡/iu, ['Saint Petersburg', 59.939, 30.314]],
  [/vladivostok|владивосток|符拉迪沃斯托克|海参崴|\bvvo\b/iu, ['Vladivostok', 43.116, 131.882]],
]
const cityLabels = cityEntries.map(([pattern, data]) => [new RegExp(`^(?:${pattern.source})$`, pattern.flags), data] as const)

const countryHints: [RegExp, string][] = [
  [/荷兰|🇳🇱|\bNL\b/u, 'Amsterdam'], [/德国|🇩🇪|\bDE\b/u, 'Frankfurt'],
  [/英国|🇬🇧|\b(?:GB|UK)\b/u, 'London'], [/日本|🇯🇵|\bJP\b/u, 'Tokyo'],
  [/韩国|🇰🇷|\bKR\b/u, 'Seoul'], [/台湾|臺灣|🇹🇼|\bTW\b/u, 'Taipei'],
  [/加拿大|🇨🇦|\bCA\b/u, 'Toronto'], [/法国|🇫🇷|\bFR\b/u, 'Paris'],
  [/瑞士|🇨🇭|\bCH\b/u, 'Zurich'], [/芬兰|🇫🇮|\bFI\b/u, 'Helsinki'],
  [/波兰|🇵🇱|\bPL\b/u, 'Warsaw'], [/西班牙|🇪🇸|\bES\b/u, 'Madrid'],
  [/意大利|🇮🇹|\bIT\b/u, 'Milan'], [/瑞典|🇸🇪|\bSE\b/u, 'Stockholm'],
  [/澳大利亚|澳洲|🇦🇺|\bAU\b/u, 'Sydney'], [/新西兰|🇳🇿|\bNZ\b/u, 'Auckland'],
  [/印度|🇮🇳|\bIN\b/u, 'Mumbai'], [/巴西|🇧🇷|\bBR\b/u, 'Sao Paulo'],
  [/土耳其|🇹🇷|\bTR\b/u, 'Istanbul'], [/阿联酋|🇦🇪|\bAE\b/u, 'Dubai'],
  [/俄罗斯|🇷🇺|\bRU\b/u, 'Moscow'], [/中国|🇨🇳|\bCN\b/u, 'Beijing'],
]

export const validCoords = (lat: unknown, lng: unknown) =>
  finite(lat) && finite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
const place = ([city, lat, lng]: Place): Geo => ({ city, lat, lng })
const englishRegions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
const shortEnglishRegions = new Intl.DisplayNames(['en'], { type: 'region', style: 'short', fallback: 'none' })

export function countryNameEn(code?: string) {
  const region = code?.trim().toUpperCase()
  if (!region || !/^[A-Z]{2}$/.test(region) || region === 'ZZ') return ''
  const names = region === 'HK' || region === 'MO' ? shortEnglishRegions : englishRegions
  return names.of(region === 'UK' ? 'GB' : region) ?? ''
}

export function cityNameEn(city?: string) {
  const label = city?.trim() ?? ''
  if (label === '自定义坐标') return 'Custom'
  if (/^frankfurt\s+am\s+main\b/i.test(label)) return 'Frankfurt'
  const known = cityLabels.find(([pattern]) => pattern.test(label))?.[1][0]
  return known ?? (/\p{Script=Han}/u.test(label) ? (lookupCity(label)?.city ?? label) : label)
}

export function formatGeoLocation(city?: string, countryCode?: string) {
  const name = cityNameEn(city)
  const country = countryNameEn(countryCode)
  return name && country && name.toLowerCase() !== country.toLowerCase() &&
    !name.toLowerCase().endsWith(', ' + country.toLowerCase())
    ? `${name}, ${country}`
    : name || country
}

export function cityRules(text: string) {
  return text.split(/\r?\n/).flatMap((line) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return []
    const [keyword, city, latStr, lngStr] = line.split(line.includes('|') ? '|' : ',').map((value) => value.trim())
    const lat = Number(latStr)
    const lng = Number(lngStr)
    return keyword && city && latStr && lngStr && validCoords(lat, lng)
      ? [{ keyword: keyword.toLowerCase(), city: cityNameEn(city), lat, lng }]
      : []
  })
}

export function lookupCity(text: string, rules: ReturnType<typeof cityRules> = []): Geo | undefined {
  const custom = rules.find((rule) => text.toLowerCase().includes(rule.keyword))
  if (custom) return { city: custom.city, lat: custom.lat, lng: custom.lng }
  const match = cityEntries.find(([pattern]) => pattern.test(text))
  return match ? place(match[1]) : undefined
}

type NodeLocation = { geo: Geo; source: 'manual' | 'hint' | 'ip' | 'legacy' | 'fallback' }

export function locateNode(node: Node, meta: NodeMeta | undefined, rules: ReturnType<typeof cityRules>): NodeLocation | undefined {
  const custom = rules.find((rule) => node.name.toLowerCase().includes(rule.keyword))
  if (custom && meta?.geoSource === 'ip') {
    const { city, lat, lng } = custom
    return { geo: { city, lat, lng }, source: 'manual' }
  }
  if (meta && finite(meta.lat) && finite(meta.lng) && validCoords(meta.lat, meta.lng)) {
    const city = cityNameEn(meta.city) || lookupCity(node.name, rules)?.city || 'Custom'
    const source = meta.geoSource ?? (meta.city && city !== 'Custom' ? 'legacy' : 'manual')
    return { geo: { city, lat: meta.lat, lng: meta.lng }, source }
  }
  const cityHint = countryHints.find(([pattern]) => pattern.test(node.name))?.[1]
  const inferred = lookupCity(meta?.city ?? '', rules) ?? lookupCity(node.name, rules)
  if (inferred) {
    return {
      geo: { ...inferred, city: cityNameEn(meta?.city) || inferred.city },
      source: custom || meta?.geoSource === 'manual' ? 'manual' : meta?.geoSource ?? 'hint',
    }
  }
  const code = str(node.country).trim().toUpperCase().replace(/^UK$/, 'GB')
  const hub =
    code === 'US'
      ? /light\s*layer/i.test(node.name + ' ' + str(meta?.asnOrg))
        ? 'Los Angeles'
        : /inter\s*server/i.test(node.name + ' ' + str(meta?.asnOrg))
          ? 'Secaucus'
          : ''
      : code === 'DE' ? undefined : regionalHubs[code]?.[0]
  const geo = lookupCity(hub || cityHint || '') ?? (Object.hasOwn(capitals, code) ? place(capitals[code]) : undefined)
  return geo && { geo: { ...geo, city: cityNameEn(meta?.city) || geo.city }, source: 'fallback' }
}

export function nodeGeo(node: Node, meta: NodeMeta | undefined, rules: ReturnType<typeof cityRules>) {
  return locateNode(node, meta, rules)?.geo
}

export function readMeta(text: string): MetaMap {
  return Object.fromEntries(
    Object.entries(jsonObject(text)).map(([id, raw]) => {
      const data = record(raw)
      const meta: NodeMeta = {}
      if (data.geoSource === 'manual' || data.geoSource === 'ip') meta.geoSource = data.geoSource
      if (validPort(data.meshPort)) meta.meshPort = data.meshPort
      for (const key of ['city', 'asn', 'asnOrg', 'currency', 'billingCycle'] as const) {
        const value = str(data[key])
        if (value.trim()) meta[key] = value
      }
      for (const key of ['expireDate', 'renewDate'] as const) {
        if (dateDay(data[key]) !== null) meta[key] = str(data[key]).slice(0, 10)
      }
      const { lat, lng, price } = data
      if (finite(lat) && Math.abs(lat) <= 90) meta.lat = lat
      if (finite(lng) && Math.abs(lng) <= 180) meta.lng = lng
      if (finite(price) && price >= 0) meta.price = price
      const routes = record(data.routes)
      const valid = Object.fromEntries(
        ['ct', 'cu', 'cm'].filter((key) => str(routes[key]).trim()).map((key) => [key, str(routes[key])]),
      )
      if (Object.keys(valid).length) meta.routes = valid
      return [id, meta]
    }),
  )
}

const rad = Math.PI / 180

export function haversineKm(a: Pick<Geo, 'lat' | 'lng'>, b: Pick<Geo, 'lat' | 'lng'>) {
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const sinLat = Math.sin(dLat / 2)
  const sinLng = Math.sin(dLng / 2)
  const h = sinLat * sinLat + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * sinLng * sinLng
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
}

const regionalHubs: Record<string, string[]> = {
  US: ['Los Angeles', 'San Jose', 'Seattle', 'Dallas', 'Chicago', 'New York', 'Ashburn', 'Miami', 'Portland', 'Atlanta', 'Denver', 'Phoenix'],
  CA: ['Toronto', 'Montreal', 'Vancouver'],
  DE: ['Frankfurt', 'Berlin', 'Munich', 'Nuremberg', 'Falkenstein'],
  GB: ['London', 'Manchester'],
  JP: ['Tokyo', 'Osaka'],
  CN: ['Beijing', 'Shanghai', 'Guangzhou', 'Shenzhen', 'Chengdu'],
  NL: ['Amsterdam'],
  SG: ['Singapore'],
  HK: ['Hong Kong'],
  TW: ['Taipei', 'Kaohsiung'],
  KR: ['Seoul', 'Busan'],
  FR: ['Paris', 'Marseille', 'Lyon', 'Strasbourg'],
  PL: ['Warsaw', 'Poznan', 'Krakow'],
  FI: ['Helsinki', 'Tampere'],
  SE: ['Stockholm', 'Gothenburg'],
  CH: ['Zurich', 'Geneva'],
  IT: ['Milan', 'Rome'],
  ES: ['Madrid', 'Barcelona'],
  AU: ['Sydney', 'Melbourne', 'Brisbane', 'Perth'],
  NZ: ['Auckland'],
  IN: ['Mumbai', 'Delhi', 'Bangalore', 'Chennai'],
  BR: ['Sao Paulo', 'Rio de Janeiro', 'Brasilia', 'Fortaleza'],
  CL: ['Santiago'],
  AR: ['Buenos Aires'],
  TR: ['Istanbul', 'Ankara'],
  AE: ['Dubai', 'Abu Dhabi'],
  RU: ['Moscow', 'Saint Petersburg', 'Vladivostok'],
}

type RttAnchor = { geo: Geo; rtt: number; fixed: boolean }

function scoreLocation(location: Geo, anchors: RttAnchor[]) {
  let error = 0
  let outliers = 0
  let plausible = true
  for (const { geo, rtt } of anchors) {
    const km = haversineKm(location, geo)
    // A direct North Pacific crossing can be closer to the propagation floor than other routes.
    const crossesNorthPacific = location.lat >= 15 && geo.lat >= 15 && Math.abs(location.lng - geo.lng) > 180
    const typical = km / (crossesNorthPacific ? 90 : 75) + 4
    const residual = Math.abs(rtt - typical)
    error += residual
    if (residual >= 15) outliers++
    if (rtt < km / 105) plausible = false
  }
  return { error: error / anchors.length, outliers, plausible }
}

export function calibrateBeaconsByRtt(
  nodes: Node[],
  locations: ReadonlyMap<string, NodeLocation | undefined>,
  links: MeshLink[],
) {
  const bySource = new Map<string, Map<string, RttAnchor>>()
  const directed = new Map(links.map((link) => [link.key, link.probe]))
  for (const link of links) {
    const id = String(link.source.id)
    const peer = String(link.target.id)
    const anchor = locations.get(peer)
    const forward = link.probe.latest
    const reverse = (link.reverse ?? directed.get(JSON.stringify([peer, id])))?.latest
    if (!anchor || anchor.source === 'fallback' || !finite(forward) || !finite(reverse) || forward <= 0 || reverse <= 0) continue
    let neighbors = bySource.get(id)
    if (!neighbors) bySource.set(id, (neighbors = new Map()))
    neighbors.set(peer, { geo: anchor.geo, rtt: Math.min(forward, reverse), fixed: anchor.source === 'manual' || anchor.source === 'hint' })
  }

  const result = new Map([...locations].map(([id, location]) => [id, location?.geo]))
  for (const node of nodes) {
    const id = String(node.id)
    const location = locations.get(id)
    const candidates = regionalHubs[str(node.country).trim().toUpperCase().replace(/^UK$/, 'GB')]
    const neighbors = bySource.get(id)
    if (!location || location.source === 'manual' || location.source === 'hint' || !Array.isArray(candidates) || !neighbors) continue

    // One metro counts as one observation. Prefer pinned/named anchors and the fastest intra-metro sample.
    const anchors: RttAnchor[] = []
    for (const anchor of [...neighbors.values()].sort((a, b) => Number(b.fixed) - Number(a.fixed) || a.rtt - b.rtt)) {
      if (!anchors.some(({ geo }) => haversineKm(geo, anchor.geo) < 150)) anchors.push(anchor)
    }
    const fixed = anchors.filter(({ fixed }) => fixed)
    const evidence = fixed.length >= 2 ? fixed : anchors
    if (evidence.length < 2) continue
    const baseline = scoreLocation(location.geo, evidence)
    // Congested or indirect routing can inflate RTT, so also require a propagation-floor contradiction.
    if (baseline.plausible || baseline.outliers < 2) continue
    let bestError = baseline.error * 0.6
    for (const city of candidates) {
      const candidate = lookupCity(city)!
      if (haversineKm(location.geo, candidate) < 500) continue
      const score = scoreLocation(candidate, anchors)
      if (!score.plausible) continue
      const error = evidence === anchors ? score.error : scoreLocation(candidate, evidence).error
      if (error < bestError) {
        result.set(id, candidate)
        bestError = error
      }
    }
  }
  return result
}

export type Vector = readonly [number, number, number]
export function unit(lat: number, lng: number): Vector {
  const a = lat * rad
  const b = lng * rad
  return [Math.sin(b) * Math.cos(a), Math.sin(a), Math.cos(b) * Math.cos(a)]
}

export function greatCircle(a: Vector, b: Vector, t: number): Vector {
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
  const angle = Math.acos(dot)
  if (angle < 1e-6) return a
  const normal = b.map((value, i) => value - a[i] * dot)
  const length = Math.hypot(...normal)
  const fallback = Math.abs(a[1]) < 0.9 ? [-a[2], 0, a[0]] : [0, -a[2], a[1]]
  const tangent = length > 1e-6 ? normal.map((x) => x / length) : fallback.map((x) => x / Math.hypot(...fallback))
  return a.map((v, i) => v * Math.cos(t * angle) + tangent[i] * Math.sin(t * angle)) as unknown as Vector
}

const cityCodes: Record<string, string> = {
  'Amsterdam': 'AMS',
  'Frankfurt': 'FRA',
  'London': 'LON',
  'Osaka': 'KIX',
  'Tokyo': 'TYO',
  'Singapore': 'SIN',
  'Hong Kong': 'HKG',
  'Taipei': 'TPE',
  'Seoul': 'ICN',
  'Shanghai': 'SHA',
  'Beijing': 'PEK',
  'Guangzhou': 'CAN',
  'Portland': 'PDX',
  'Ashburn': 'IAD',
  'Los Angeles': 'LAX',
  'San Jose': 'SJC',
  'Secaucus': 'EWR',
  'Newark': 'EWR',
  'New York': 'NYC',
  'Washington, DC': 'WST',
  'Seattle': 'SEA',
  'Dallas': 'DFW',
  'Chicago': 'ORD',
  'Miami': 'MIA',
  'Nuremberg': 'NUE',
  'Falkenstein': 'FSN',
  'Vancouver': 'YVR',
  'Montreal': 'YUL',
  'Toronto': 'YYZ',
  'Paris': 'CDG',
  'Zurich': 'ZRH',
  'Helsinki': 'HEL',
  'Poznan': 'POZ',
  'Madrid': 'MAD',
  'Milan': 'MIL',
  'Sydney': 'SYD',
  'Mumbai': 'BOM',
  'Sao Paulo': 'SAO',
  'Stockholm': 'ARN',
  'Istanbul': 'IST',
  'Dubai': 'DXB',
  'Berlin': 'BER',
  'Munich': 'MUC',
  'Manchester': 'MAN',
  'Kaohsiung': 'KHH',
  'Busan': 'PUS',
  'Shenzhen': 'SZX',
  'Chengdu': 'CTU',
  'Atlanta': 'ATL',
  'Denver': 'DEN',
  'Phoenix': 'PHX',
  'Marseille': 'MRS',
  'Lyon': 'LYS',
  'Strasbourg': 'SXB',
  'Geneva': 'GVA',
  'Tampere': 'TMP',
  'Warsaw': 'WAW',
  'Krakow': 'KRK',
  'Barcelona': 'BCN',
  'Rome': 'ROM',
  'Gothenburg': 'GOT',
  'Melbourne': 'MEL',
  'Perth': 'PER',
  'Brisbane': 'BNE',
  'Auckland': 'AKL',
  'Delhi': 'DEL',
  'Bangalore': 'BLR',
  'Chennai': 'MAA',
  'Rio de Janeiro': 'RIO',
  'Fortaleza': 'FOR',
  'Brasilia': 'BSB',
  'Santiago': 'SCL',
  'Buenos Aires': 'BUE',
  'Ankara': 'ESB',
  'Abu Dhabi': 'AUH',
  'Moscow': 'MOW',
  'Saint Petersburg': 'LED',
  'Vladivostok': 'VVO',
}
export function withPopCodes<T extends { node: Node; geo: Geo }>(items: T[]) {
  const codes = items.map(
    ({ node, geo }) =>
      cityCodes[lookupCity(geo.city)?.city ?? geo.city] ??
      (geo.city.toUpperCase().match(/[A-Z]{3}/)?.[0] || node.country?.toUpperCase() || 'POP'),
  )
  const seen = new Map<string, number>()
  return items.map((item, i) => {
    const code = codes[i],
      index = (seen.get(code) ?? 0) + 1
    seen.set(code, index)
    return { ...item, pop: codes.indexOf(code) === codes.lastIndexOf(code) ? code : code + index }
  })
}
