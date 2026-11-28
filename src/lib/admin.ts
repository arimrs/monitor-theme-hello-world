import ipaddr from 'ipaddr.js'
import { counterKeys, validBytes, trafficModes, type TrafficPatch, type QuotaPatch } from './traffic'
import { api, requestJson, withTimeout } from './http'
import { withHubLock } from './locks'
import { meshTaskName, normalizeAsn } from './mesh'
import { validCoords } from './geo'
import { canonicalCycle, finite, parseNodes, str } from './protocol'
import { record } from './schema.mjs'
import type { Node, NodeMeta } from './types'

export async function adminNodes() {
  const response = await api<unknown>('/api/nodes')
  if (record(response).admin !== true) throw new Error('需要以管理员身份重新登录')
  return parseNodes(response)
}

export type Task = { id: number; name: string; target: string; interval: number; nodes: number[] }
type PlannedTask = { name: string; target: string; consumerIds: number[]; task?: Task }
export const getTasks = async () => (await api<{ tasks: Task[] }>('/api/ping-tasks')).tasks

function normalizedIp(value: string) {
  const ip = value.trim().replace(/^\[|\]$/g, '')
  if (ipaddr.IPv4.isValidFourPartDecimal(ip)) return ipaddr.IPv4.parse(ip).toString()
  if (!ip.includes('%') && ipaddr.IPv6.isValid(ip)) return ipaddr.IPv6.parse(ip).toRFC5952String()
  return ''
}

function nodeIps(node: Node) {
  return [normalizedIp(str(node.ipv4)), normalizedIp(str(node.ipv6))].filter(Boolean)
}

function extractTargetHost(target: string) {
  const trimmed = target.trim()
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    return end > 1 ? normalizedIp(trimmed.slice(1, end)) : ''
  }
  return normalizedIp(trimmed) || normalizedIp(trimmed.replace(/:\d+$/, ''))
}

const ipv6Global = ipaddr.IPv6.parse('2000::')

export function isPrivateOrReservedIp(value: string) {
  const ip = normalizedIp(value)
  if (!ip) return true
  const address = ipaddr.process(ip)
  return address.range() !== 'unicast' || (address instanceof ipaddr.IPv6 && !address.match(ipv6Global, 3))
}

export function meshPlan(nodes: Node[], tasks: Task[], port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('请输入有效的 TCP 端口（1–65535）')
  const valid = nodes.filter((node) => Number.isSafeInteger(Number(node.id)) && Number(node.id) > 0)
  const assigned = new Map(
    valid.map((node) => [
      Number(node.id),
      new Set(tasks.filter((task) => task.nodes.includes(Number(node.id))).map((task) => task.id)),
    ]),
  )
  const counts = new Map([...assigned].map(([id, set]) => [id, set.size]))
  const planned: PlannedTask[] = []
  const skipped: string[] = []
  const peerIps = valid.map(nodeIps)
  const ips = peerIps.map(([ip]) => ip)
  const legacyNames = valid.map((node) => meshTaskName(node.name).toLowerCase())
  for (const [i, node] of valid.entries()) {
    const ip = ips[i]
    const dstName = `[MESH] dst:${node.id}`
    const dstLower = dstName.toLowerCase()
    const legacyLower = legacyNames[i]
    const existingTasks = tasks.filter((task) => {
      const n = task.name.trim().toLowerCase()
      const host = extractTargetHost(task.target)
      return n === dstLower || n === legacyLower || peerIps[i].includes(host)
    })
    const primaryTask =
      existingTasks.find((t) => t.name.trim().toLowerCase() === dstLower) ?? existingTasks[0]
    if (!primaryTask && (!ip || ips.indexOf(ip) !== ips.lastIndexOf(ip))) {
      skipped.push(`${node.name}（${!ip ? '缺少 IP' : '重复 IP'}）`)
      continue
    }
    const target = primaryTask?.target ?? (ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`)
    const existingIds = new Set(existingTasks.map((t) => t.id))
    const consumerIds = valid.flatMap((source) => {
      const id = Number(source.id)
      const sourceAssigned = assigned.get(id)
      const alreadyCovered = [...existingIds].some((tid) => sourceAssigned?.has(tid))
      if (id === Number(node.id) || alreadyCovered) return []
      const count = counts.get(id) ?? 0
      if (count >= 64) {
        skipped.push(`${source.name} → ${node.name}（已达 64 项）`)
        return []
      }
      counts.set(id, count + 1)
      return [id]
    })
    if (consumerIds.length) planned.push({ name: primaryTask?.name ?? dstName, target, task: primaryTask, consumerIds })
  }
  return { planned, skipped, assigned }
}

export async function provisionMesh(nodes: Node[], port: number) {
  const lockName = 'hello-world:mesh-provision'
  const run = async () => {
    const { planned, skipped, assigned } = meshPlan(nodes, await getTasks(), port)
    const additions = new Map<number, number[]>()
    let created = 0
    let applied = 0
    const failures: string[] = []
    for (const item of planned) {
      try {
        const task =
          item.task ??
          (await api<{ id: number }>(
            '/api/ping-tasks',
            requestJson('POST', {
              name: item.name,
              target: item.target,
              interval: 60,
              nodes: [],
              auto_join: false,
            }),
          ))
        if (!item.task) created++
        for (const id of item.consumerIds) additions.set(id, [...(additions.get(id) ?? []), task.id])
      } catch (error) {
        failures.push(`${item.name}：${(error as Error).message}`)
      }
    }
    for (const [id, ids] of additions) {
      const base = [...(assigned.get(id) ?? [])]
      try {
        await api(
          `/api/nodes/${id}/ping-tasks`,
          requestJson('PUT', { tasks: [...new Set([...base, ...ids])], base }),
        )
        applied += ids.length
      } catch (error) {
        failures.push(`节点 ${id}：${(error as Error).message}`)
      }
    }
    return { created, applied, skipped: skipped.length, failures }
  }
  return withHubLock(lockName, run)
}

async function lookupIp(ip: string) {
  const encoded = encodeURIComponent(ip)
  const result: NodeMeta = {}
  for (const url of [
    `https://ipwho.is/${encoded}`,
    `https://ipapi.co/${encoded}/json/`,
    `https://api.ip.sb/geoip/${encoded}`,
  ]) {
    try {
      const data = await withTimeout(8000, async (signal) => {
        const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal })
        if (!response.ok) throw new Error('地理信息服务请求失败')
        return record(await response.json())
      })
      if (data.success === false || data.error) continue
      const connection = record(data.connection)
      const noAddress = (value: unknown) => {
        const text = str(value).trim().slice(0, 120)
        return text.includes(ip) || /\b\d{1,3}(?:\.\d{1,3}){3}\b|(?:[\da-f]{0,4}:){2,}[\da-f:]{0,4}/i.test(text)
          ? ''
          : text
      }
      const asn = normalizeAsn(connection.asn ?? data.asn)
      const asnOrg = noAddress(connection.org || connection.isp || data.asn_organization || data.organization || data.org)
      const city = noAddress(data.city)
      if (asn && !result.asn) {
        result.asn = asn
        if (asnOrg) result.asnOrg = asnOrg
      } else if (asnOrg && !result.asnOrg && (!asn || asn === result.asn)) result.asnOrg = asnOrg
      if (city && !result.city) {
        result.city = city
        result.geoSource = 'ip'
      }
      const lat = finite(data.latitude) ? data.latitude : undefined
      const lng = finite(data.longitude) ? data.longitude : undefined
      if (result.lat === undefined && lat !== undefined && lng !== undefined && validCoords(lat, lng)) {
        result.lat = lat
        result.lng = lng
        result.geoSource = 'ip'
      }
      if (result.asn && result.lat !== undefined) break
    } catch {
      /* Try the next provider on network, timeout or CORS failure. */
    }
  }
  return Object.keys(result).length ? result : undefined
}

export async function discoverNodes(nodes: Node[]) {
  const enriched: [string, NodeMeta][] = []
  const missed: string[] = []
  const cache = new Map<string, NodeMeta | undefined>()
  for (const node of nodes) {
    const ip = nodeIps(node).find((candidate) => !isPrivateOrReservedIp(candidate))
    if (!ip) {
      missed.push(node.name)
      continue
    }
    if (!cache.has(ip)) cache.set(ip, await lookupIp(ip))
    const found = cache.get(ip)
    if (found) enriched.push([String(node.id), found])
    else missed.push(node.name)
  }
  return { meta: Object.fromEntries(enriched), missed }
}

export async function syncNodeFinance(node: Node, meta: NodeMeta, clearExpiry = false) {
  const patch: Record<string, unknown> = {}
  if (meta.price !== undefined) patch.price = meta.price
  if (meta.currency) {
    if (!/^[A-Z]{3}$/.test(meta.currency)) throw new Error('币种请填写三个大写字母')
    patch.currency = meta.currency
  }
  if (meta.billingCycle) {
    const cycle = canonicalCycle(meta.billingCycle)
    if (!cycle) throw new Error('付款周期无效')
    patch.billing_cycle = cycle
  }
  if (meta.expireDate) patch.expires_at = meta.expireDate
  else if (clearExpiry) patch.expires_at = null
  if (!Object.keys(patch).length) throw new Error('请先填写价格、币种、付款周期或到期日期')
  await api(`/api/nodes/${encodeURIComponent(node.id)}`, requestJson('PUT', patch))
}

export async function calibrateNodeTraffic(id: Node['id'], patch: TrafficPatch) {
  if (Object.entries(patch).some(([key, value]) => !counterKeys.some((k) => k === key) || !validBytes(value)))
    throw new Error('流量必须为非负整数字节')
  await api(`/api/nodes/${encodeURIComponent(id)}/traffic`, requestJson('PUT', patch))
}
export async function updateNodeQuota(id: Node['id'], patch: QuotaPatch) {
  if (
    (patch.traffic_limit !== undefined && !validBytes(patch.traffic_limit)) ||
    (patch.traffic_mode !== undefined && !Object.hasOwn(trafficModes, patch.traffic_mode)) ||
    (patch.traffic_reset_day !== undefined &&
      (!Number.isInteger(patch.traffic_reset_day) || patch.traffic_reset_day < 1 || patch.traffic_reset_day > 31))
  )
    throw new Error('配额设置无效')
  await api(`/api/nodes/${encodeURIComponent(id)}`, requestJson('PUT', patch))
}
