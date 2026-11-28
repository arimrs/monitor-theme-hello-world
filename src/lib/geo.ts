import { capitals } from '../data/capitals'
import { jsonObject } from './config'
import { dateDay, finite, str } from './protocol'
import { record } from './schema.mjs'
import type { Geo, MetaMap, Node, NodeMeta } from './types'

type Place = [string, number, number]
const cityEntries: [RegExp, Place][] = [
  [/amsterdam|阿姆斯特丹|荷兰|\bnl\b|🇳🇱/iu, ['Amsterdam', 52.367, 4.904]],
  [/frankfurt|法兰克福|德国|hetzner|\bfra\b|\bde\b|🇩🇪/iu, ['Frankfurt', 50.11, 8.682]],
  [/london|伦敦|英国|\blhr\b|\buk\b|\bgb\b|🇬🇧/iu, ['London', 51.507, -0.128]],
  [/osaka|大阪|\bkix\b/iu, ['Osaka', 34.694, 135.502]],
  [/tokyo|东京|日本|\btyo\b|\bjp\b|🇯🇵/iu, ['Tokyo', 35.676, 139.65]],
  [/singapore|新加坡|狮城|\bsg\b|🇸🇬/iu, ['Singapore', 1.352, 103.819]],
  [/hong[ -]?kong|香港|\bhkg?\b|🇭🇰/iu, ['Hong Kong', 22.319, 114.169]],
  [/taipei|台北|台湾|\btpe\b|🇹🇼/iu, ['Taipei', 25.033, 121.565]],
  [/seoul|首尔|韩国|\bicn\b|🇰🇷/iu, ['Seoul', 37.566, 126.978]],
  [/shanghai|上海/iu, ['Shanghai', 31.23, 121.473]],
  [/beijing|北京/iu, ['Beijing', 39.904, 116.407]],
  [/guangdong|guangzhou|广东|广州/iu, ['Guangzhou', 23.129, 113.264]],
  [/oregon|portland|俄勒冈/iu, ['Portland', 45.52, -122.68]],
  [/virginia|ashburn|弗吉尼亚/iu, ['Ashburn', 39.04, -77.48]],
  [/los angeles|洛杉矶|美西|\blax\b/iu, ['Los Angeles', 34.052, -118.244]],
  [/san jose|圣何塞|\bsjc\b/iu, ['San Jose', 37.338, -121.886]],
  [/newark|纽瓦克|\bewr\b/iu, ['Newark', 40.736, -74.172]],
  [/new york|纽约|美东|\bnyc\b/iu, ['New York', 40.713, -74.006]],
  [/seattle|西雅图/iu, ['Seattle', 47.606, -122.332]],
  [/dallas|达拉斯|\bdfw\b/iu, ['Dallas', 32.777, -96.797]],
  [/toronto|多伦多|\byyz\b|🇨🇦/iu, ['Toronto', 43.653, -79.383]],
  [/paris|巴黎|法国|\bcdg\b|🇫🇷/iu, ['Paris', 48.857, 2.352]],
  [/zurich|苏黎世|瑞士|🇨🇭/iu, ['Zurich', 47.377, 8.542]],
  [/helsinki|赫尔辛基|芬兰|🇫🇮/iu, ['Helsinki', 60.17, 24.938]],
  [/poznan|poznań|波兹南|波兰|🇵🇱/iu, ['Poznan', 52.407, 16.925]],
  [/madrid|马德里|西班牙|🇪🇸/iu, ['Madrid', 40.417, -3.704]],
  [/milan|米兰|意大利|🇮🇹/iu, ['Milan', 45.464, 9.19]],
  [/sydney|悉尼|🇦🇺/iu, ['Sydney', -33.869, 151.209]],
  [/mumbai|孟买|🇮🇳/iu, ['Mumbai', 19.076, 72.878]],
  [/são paulo|sao paulo|圣保罗|🇧🇷/iu, ['Sao Paulo', -23.55, -46.633]],
  [/stockholm|斯德哥尔摩|🇸🇪/iu, ['Stockholm', 59.329, 18.069]],
  [/istanbul|伊斯坦布尔|🇹🇷/iu, ['Istanbul', 41.008, 28.978]],
  [/dubai|迪拜|🇦🇪/iu, ['Dubai', 25.204, 55.27]],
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
  if (label === '马赛') return 'Marseille'
  if (label === '芝加哥') return 'Chicago'
  return /\p{Script=Han}/u.test(label) ? (lookupCity(label)?.city ?? label) : label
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

export function nodeGeo(node: Node, meta: NodeMeta | undefined, rules: ReturnType<typeof cityRules>) {
  if (meta && finite(meta.lat) && finite(meta.lng) && validCoords(meta.lat, meta.lng)) {
    return { city: cityNameEn(meta.city) || lookupCity(node.name, rules)?.city || 'Custom', lat: meta.lat, lng: meta.lng }
  }
  const inferred = lookupCity(meta?.city ?? '', rules) ?? lookupCity(node.name, rules)
  const code = str(node.country).toUpperCase()
  const hub =
    code === 'US'
      ? /lightlayer/i.test(node.name)
        ? 'San Jose'
        : /interserver/i.test(node.name)
          ? 'Newark'
          : ''
      : ({ CA: 'Toronto', NL: 'Amsterdam', JP: 'Tokyo', SG: 'Singapore', GB: 'London' } as Record<string, string>)[
          code
        ]
  const geo =
    inferred ?? lookupCity(hub || '') ?? (Object.hasOwn(capitals, code) ? place(capitals[code]) : undefined)
  return geo && meta?.city ? { ...geo, city: cityNameEn(meta.city) } : geo
}

export function readMeta(text: string): MetaMap {
  return Object.fromEntries(
    Object.entries(jsonObject(text)).map(([id, raw]) => {
      const data = record(raw)
      const meta: NodeMeta = {}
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
  'Newark': 'EWR',
  'New York': 'NYC',
  'Seattle': 'SEA',
  'Dallas': 'DFW',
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
