import { capitals } from '../data/capitals'
import { jsonObject } from './config'
import { dateDay, finite, str } from './protocol'
import { record } from './schema.mjs'
import type { Geo, MetaMap, Node, NodeMeta } from './types'

type Place = [string, number, number]
const cityEntries: [RegExp, Place][] = [
  [/amsterdam|阿姆斯特丹|荷兰|\bnl\b|🇳🇱/iu, ['阿姆斯特丹', 52.367, 4.904]],
  [/frankfurt|法兰克福|德国|hetzner|\bfra\b|\bde\b|🇩🇪/iu, ['法兰克福', 50.11, 8.682]],
  [/london|伦敦|英国|\blhr\b|\buk\b|\bgb\b|🇬🇧/iu, ['伦敦', 51.507, -0.128]],
  [/osaka|大阪|\bkix\b/iu, ['大阪', 34.694, 135.502]],
  [/tokyo|东京|日本|\btyo\b|\bjp\b|🇯🇵/iu, ['东京', 35.676, 139.65]],
  [/singapore|新加坡|狮城|\bsg\b|🇸🇬/iu, ['新加坡', 1.352, 103.819]],
  [/hong[ -]?kong|香港|\bhkg?\b|🇭🇰/iu, ['香港', 22.319, 114.169]],
  [/taipei|台北|台湾|\btpe\b|🇹🇼/iu, ['台北', 25.033, 121.565]],
  [/seoul|首尔|韩国|\bicn\b|🇰🇷/iu, ['首尔', 37.566, 126.978]],
  [/shanghai|上海/iu, ['上海', 31.23, 121.473]],
  [/beijing|北京/iu, ['北京', 39.904, 116.407]],
  [/guangdong|guangzhou|广东|广州/iu, ['广州', 23.129, 113.264]],
  [/oregon|portland|俄勒冈/iu, ['波特兰', 45.52, -122.68]],
  [/virginia|ashburn|弗吉尼亚/iu, ['阿什本', 39.04, -77.48]],
  [/los angeles|洛杉矶|美西|\blax\b/iu, ['洛杉矶', 34.052, -118.244]],
  [/san jose|圣何塞|\bsjc\b/iu, ['圣何塞', 37.338, -121.886]],
  [/newark|纽瓦克|\bewr\b/iu, ['纽瓦克', 40.736, -74.172]],
  [/new york|纽约|美东|\bnyc\b/iu, ['纽约', 40.713, -74.006]],
  [/seattle|西雅图/iu, ['西雅图', 47.606, -122.332]],
  [/dallas|达拉斯|\bdfw\b/iu, ['达拉斯', 32.777, -96.797]],
  [/toronto|多伦多|\byyz\b|🇨🇦/iu, ['多伦多', 43.653, -79.383]],
  [/paris|巴黎|法国|\bcdg\b|🇫🇷/iu, ['巴黎', 48.857, 2.352]],
  [/zurich|苏黎世|瑞士|🇨🇭/iu, ['苏黎世', 47.377, 8.542]],
  [/helsinki|赫尔辛基|芬兰|🇫🇮/iu, ['赫尔辛基', 60.17, 24.938]],
  [/poznan|poznań|波兹南|波兰|🇵🇱/iu, ['波兹南', 52.407, 16.925]],
  [/madrid|马德里|西班牙|🇪🇸/iu, ['马德里', 40.417, -3.704]],
  [/milan|米兰|意大利|🇮🇹/iu, ['米兰', 45.464, 9.19]],
  [/sydney|悉尼|🇦🇺/iu, ['悉尼', -33.869, 151.209]],
  [/mumbai|孟买|🇮🇳/iu, ['孟买', 19.076, 72.878]],
  [/são paulo|sao paulo|圣保罗|🇧🇷/iu, ['圣保罗', -23.55, -46.633]],
  [/stockholm|斯德哥尔摩|🇸🇪/iu, ['斯德哥尔摩', 59.329, 18.069]],
  [/istanbul|伊斯坦布尔|🇹🇷/iu, ['伊斯坦布尔', 41.008, 28.978]],
  [/dubai|迪拜|🇦🇪/iu, ['迪拜', 25.204, 55.27]],
]

export const validCoords = (lat: unknown, lng: unknown) =>
  finite(lat) && finite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
const place = ([city, lat, lng]: Place): Geo => ({ city, lat, lng })

export function cityRules(text: string) {
  return text.split(/\r?\n/).flatMap((line) => {
    if (!line.trim() || line.trimStart().startsWith('#')) return []
    const [keyword, city, latStr, lngStr] = line.split(line.includes('|') ? '|' : ',').map((value) => value.trim())
    const lat = Number(latStr)
    const lng = Number(lngStr)
    return keyword && city && latStr && lngStr && validCoords(lat, lng)
      ? [{ keyword: keyword.toLowerCase(), city, lat, lng }]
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
    return { city: meta.city || lookupCity(node.name, rules)?.city || '自定义坐标', lat: meta.lat, lng: meta.lng }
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
  return geo && meta?.city ? { ...geo, city: meta.city } : geo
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
  阿姆斯特丹: 'AMS',
  法兰克福: 'FRA',
  伦敦: 'LON',
  大阪: 'KIX',
  东京: 'TYO',
  新加坡: 'SIN',
  香港: 'HKG',
  台北: 'TPE',
  首尔: 'ICN',
  上海: 'SHA',
  北京: 'PEK',
  广州: 'CAN',
  波特兰: 'PDX',
  阿什本: 'IAD',
  洛杉矶: 'LAX',
  圣何塞: 'SJC',
  纽瓦克: 'EWR',
  纽约: 'NYC',
  西雅图: 'SEA',
  达拉斯: 'DFW',
  多伦多: 'YYZ',
  巴黎: 'CDG',
  苏黎世: 'ZRH',
  赫尔辛基: 'HEL',
  波兹南: 'POZ',
  马德里: 'MAD',
  米兰: 'MIL',
  悉尼: 'SYD',
  孟买: 'BOM',
  圣保罗: 'SAO',
  斯德哥尔摩: 'ARN',
  伊斯坦布尔: 'IST',
  迪拜: 'DXB',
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
