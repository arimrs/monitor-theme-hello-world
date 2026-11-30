import ipaddr from 'ipaddr.js'
import { counterKeys, validBytes, trafficModes, type TrafficPatch, type QuotaPatch } from './traffic'
import { api, HttpError, requestJson, withTimeout } from './http'
import { withHubLock } from './locks'
import { managedMeshName, meshTaskName, normalizeAsn } from './mesh'
import { validCoords } from './geo'
import { canonicalCycle, finite, parseNodes, str, validPort } from './protocol'
import { record } from './schema.mjs'
import type { MetaMap, Node, NodeMeta } from './types'

export async function adminNodes() {
  const response = await api<unknown>('/api/nodes')
  if (record(response).admin !== true) throw new Error('需要以管理员身份重新登录')
  return parseNodes(response)
}

export type Task = {
  id: number
  name: string
  target: string
  interval: number
  nodes: number[]
  auto_join?: boolean
}
type PlannedTask = { name: string; target: string; consumerIds: number[]; task?: Task; needsUpdate?: true }
type MeshOptions = { syncPorts?: boolean }
export const getTasks = async () => (await api<{ tasks: Task[] }>('/api/ping-tasks')).tasks

function normalizedIp(value: string) {
  const ip = value.trim().replace(/^\[|\]$/g, '')
  if (ipaddr.IPv4.isValidFourPartDecimal(ip)) return ipaddr.IPv4.parse(ip).toString()
  if (!ip.includes('%') && ipaddr.IPv6.isValid(ip)) {
    const address = ipaddr.IPv6.parse(ip)
    return address.isIPv4MappedAddress() ? address.toIPv4Address().toString() : address.toRFC5952String()
  }
  return ''
}

export function nodeIps(node: Node) {
  const addresses = Array.isArray(node.addresses)
    ? node.addresses
        .map((entry) => normalizedIp(str(entry?.ip)) || normalizedIp(str(entry?.address)))
        .filter(Boolean)
    : []
  const legacy = [node.ipv4_pin, node.ipv4, node.ipv4_auto, node.ipv6_pin, node.ipv6, node.ipv6_auto, node.ip]
  const unique = [
    ...new Set([
      ...addresses.filter((ip) => !ip.includes(':')),
      ...addresses.filter((ip) => ip.includes(':')),
      ...legacy.map((value) => normalizedIp(str(value))).filter(Boolean),
    ]),
  ]
  const publicIps = unique.filter((ip) => !isPrivateOrReservedIp(ip))
  return publicIps.length ? publicIps : unique
}

function tcpTarget(ip: string, port: number) {
  return ip.includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`
}

function literalTarget(target: string) {
  const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(target.trim())
  if (!match) return
  const ip = normalizedIp(match[1] ?? match[2])
  const port = Number(match[3])
  if (ip && validPort(port)) return { ip, target: tcpTarget(ip, port) }
}

const ipv6Global = ipaddr.IPv6.parse('2000::')

export function isPrivateOrReservedIp(value: string) {
  const ip = normalizedIp(value)
  if (!ip) return true
  const address = ipaddr.process(ip)
  return address.range() !== 'unicast' || (address instanceof ipaddr.IPv6 && !address.match(ipv6Global, 3))
}

function uniqueMatch<T>(items: T[], predicate: (item: T) => boolean) {
  const matches = items.filter(predicate)
  return matches.length === 1 ? matches[0] : undefined
}

export function meshPlan(
  nodes: Node[],
  tasks: Task[],
  defaultPort: number,
  nodeMeta?: MetaMap,
  options?: MeshOptions,
) {
  if (!validPort(defaultPort)) throw new Error('请输入有效的 TCP 端口（1–65535）')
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
  const peers = valid.map((node) => {
    const id = Number(node.id)
    const meshPort = nodeMeta?.[id]?.meshPort
    const port = meshPort ?? defaultPort
    if (!validPort(port)) throw new Error(`${node.name}：请输入有效的 TCP 端口（1–65535）`)
    const ips = nodeIps(node)
    return {
      node,
      id,
      ips,
      meshPort,
      candidates: ips.map((ip) => tcpTarget(ip, port)),
      legacyName: meshTaskName(node.name).toLowerCase(),
      tasks: [] as Task[],
    }
  })
  const byId = new Map(peers.map((peer) => [peer.id, peer]))
  const matchedByIp: { task: Task; targetId: number }[] = []
  const taskTargets = new Map<number, ReturnType<typeof literalTarget>>()
  for (const task of tasks) {
    const name = task.name.trim()
    const current = literalTarget(task.target)
    taskTargets.set(task.id, current)
    const managed = managedMeshName.exec(name)
    if (managed) {
      byId.get(Number(managed[1]))?.tasks.push(task)
      continue
    }
    const legacy = uniqueMatch(peers, (peer) => peer.legacyName === name.toLowerCase())
    if (legacy) {
      legacy.tasks.push(task)
      continue
    }
    const ip = current?.ip ?? normalizedIp(task.target)
    if (!ip) continue
    const peer =
      (current && uniqueMatch(peers, ({ candidates }) => candidates.includes(current.target))) ??
      uniqueMatch(peers, ({ ips }) => ips.includes(ip))
    if (peer) {
      peer.tasks.push(task)
      matchedByIp.push({ task, targetId: peer.id })
    }
  }

  // Prefer the first free endpoint. If a peer has none, move an earlier peer to
  // an alternate address when that makes room for both.
  type Peer = (typeof peers)[number]
  const owners = new Map<string, Peer>()
  const targets = new Map<number, string>()
  const destinations = peers.map((peer) => {
    const primary = peer.tasks.find((task) => managedMeshName.test(task.name.trim())) ?? peer.tasks[0]
    const current = primary && taskTargets.get(primary.id)
    const canUpdate =
      current &&
      managedMeshName.test(primary.name.trim()) &&
      (!peer.ips.includes(current.ip) || peer.meshPort !== undefined || options?.syncPorts === true)
    return { peer, primary, current, canUpdate }
  })
  const retainedTargets = new Map<string, Set<number>>()
  const retain = (target: string, id: number) => {
    const ids = retainedTargets.get(target) ?? new Set<number>()
    ids.add(id)
    retainedTargets.set(target, ids)
  }
  for (const { peer, primary, canUpdate } of destinations) {
    for (const task of peer.tasks) {
      const target = taskTargets.get(task.id)?.target
      if (!target || (task === primary && canUpdate && peer.ips.length)) continue
      retain(target, peer.id)
    }
  }
  const allocate = (peer: Peer, seen: Set<string>): boolean => {
    const claim = (target: string) => {
      owners.set(target, peer)
      targets.set(peer.id, target)
      return true
    }
    const available = peer.candidates.filter((target) => {
      const retained = retainedTargets.get(target)
      return !seen.has(target) && (!retained || (retained.size === 1 && retained.has(peer.id)))
    })
    const free = available.find((target) => !owners.has(target))
    if (free) return claim(free)
    return available.some((target) => {
      if (seen.has(target)) return false
      seen.add(target)
      const owner = owners.get(target)
      return owner !== undefined && allocate(owner, seen) && claim(target)
    })
  }
  const pending = destinations.filter(
    ({ peer, primary, canUpdate }) => peer.ips.length && (!primary || canUpdate),
  )
  pending.sort((a, b) => a.peer.id - b.peer.id)
  const unassignable = new Set<number>()
  for (;;) {
    owners.clear()
    targets.clear()
    for (const { peer } of pending) if (!unassignable.has(peer.id)) allocate(peer, new Set())
    const stillInUse = pending.filter(
      ({ peer, current }) => current && !targets.has(peer.id) && !unassignable.has(peer.id),
    )
    if (!stillInUse.length) break
    // A task we cannot move still occupies its old endpoint.
    for (const { peer, current } of stillInUse) {
      retain(current!.target, peer.id)
      unassignable.add(peer.id)
    }
  }

  for (const { peer, primary: primaryTask, current, canUpdate } of destinations) {
    const { node, id, ips, tasks: existingTasks } = peer
    const dstName = `[MESH] dst:${id}`
    const desired = targets.get(id)
    if ((!primaryTask || (canUpdate && ips.length)) && !desired) {
      skipped.push(`${node.name}（${ips.length ? '重复 IP / 端口' : '缺少 IP'}）`)
      continue
    }
    const needsUpdate = Boolean(canUpdate && desired && current?.target !== desired)
    const existingIds = existingTasks.map((task) => task.id)
    const consumerIds = valid.flatMap((source) => {
      const sourceId = Number(source.id)
      const sourceAssigned = assigned.get(sourceId)
      if (sourceId === id || existingIds.some((taskId) => sourceAssigned?.has(taskId))) return []
      const count = counts.get(sourceId) ?? 0
      if (count >= 64) {
        skipped.push(`${source.name} → ${node.name}（已达 64 项）`)
        return []
      }
      counts.set(sourceId, count + 1)
      return [sourceId]
    })
    if (consumerIds.length || needsUpdate) {
      planned.push({
        name: primaryTask?.name ?? dstName,
        target: (needsUpdate ? desired : (primaryTask?.target ?? desired))!,
        task: primaryTask,
        consumerIds,
        ...(needsUpdate && { needsUpdate: true }),
      })
    }
  }
  return { planned, skipped, assigned, matchedByIp }
}

export async function provisionMesh(nodes: Node[], port: number, nodeMeta?: MetaMap, options?: MeshOptions) {
  const lockName = 'hello-world:mesh-provision'
  const run = async () => {
    const { planned, skipped, assigned, matchedByIp } = meshPlan(
      nodes,
      await getTasks(),
      port,
      nodeMeta,
      options,
    )
    const additions = new Map<number, Task[]>()
    let created = 0
    let applied = 0
    const failures: string[] = []
    // Move existing tasks before creating tasks that may use a released endpoint.
    const updates = planned.filter((item) => item.needsUpdate)
    const failedTargets = new Set<string>()
    for (const item of [...updates, ...planned.filter((item) => !item.needsUpdate)]) {
      try {
        if (item.task && item.needsUpdate) {
          await api(
            '/api/ping-tasks',
            requestJson('POST', {
              id: item.task.id,
              name: item.task.name,
              target: item.target,
              interval: item.task.interval || 60,
              nodes: [...new Set([...item.task.nodes, ...item.consumerIds])],
              auto_join: false,
              base: item.task.nodes,
            }),
          )
          applied++
          continue
        }
        let task = item.task
        if (!task) {
          if (failedTargets.has(item.target)) throw new Error('端口/IP 仍被更新失败的任务占用')
          const fields = { name: item.name, target: item.target, interval: 60, nodes: [], auto_join: false }
          const { id } = await api<{ id: number }>('/api/ping-tasks', requestJson('POST', fields))
          task = { ...fields, id }
          created++
        }
        for (const id of item.consumerIds) additions.set(id, [...(additions.get(id) ?? []), task])
      } catch (error) {
        if (item.task && item.needsUpdate) {
          const old = literalTarget(item.task.target)
          if (old) failedTargets.add(old.target)
        }
        failures.push(`${item.name}：${(error as Error).message}`)
      }
    }
    const legacyAssignments = new Map<Task, number[]>()
    let legacyHub = false
    for (const [id, tasks] of additions) {
      const base = [...(assigned.get(id) ?? [])]
      if (!legacyHub) {
        try {
          await api(
            `/api/nodes/${id}/ping-tasks`,
            requestJson('PUT', { tasks: [...new Set([...base, ...tasks.map((task) => task.id)])], base }),
          )
          applied += tasks.length
          continue
        } catch (error) {
          if (!(error instanceof HttpError) || ![404, 405].includes(error.status)) {
            failures.push(`节点 ${id}：${(error as Error).message}`)
            continue
          }
          legacyHub = true
        }
      }
      for (const task of tasks) legacyAssignments.set(task, [...(legacyAssignments.get(task) ?? []), id])
    }
    // Older Hubs only support saving assignments on the task itself.
    for (const [task, ids] of legacyAssignments) {
      try {
        await api(
          '/api/ping-tasks',
          requestJson('POST', {
            ...task,
            nodes: [...new Set([...task.nodes, ...ids])],
            base: task.nodes,
          }),
        )
        applied += ids.length
      } catch (error) {
        failures.push(`${task.name}：${(error as Error).message}`)
      }
    }
    return { created, applied, skipped: skipped.length, failures, matchedByIp }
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
        return text.includes(ip) ||
          /\b\d{1,3}(?:\.\d{1,3}){3}\b|(?:[\da-f]{0,4}:){2,}[\da-f:]{0,4}/i.test(text)
          ? ''
          : text
      }
      const asn = normalizeAsn(connection.asn ?? data.asn)
      const asnOrg = noAddress(
        connection.org || connection.isp || data.asn_organization || data.organization || data.org,
      )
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
  const cache = new Map<string, NodeMeta | undefined>()
  const peers = nodes.map((node) => ({ node, ip: nodeIps(node).find((ip) => !isPrivateOrReservedIp(ip)) }))
  const ips = [...new Set(peers.flatMap(({ ip }) => (ip ? [ip] : [])))]
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(3, ips.length) }, async () => {
      while (next < ips.length) {
        const ip = ips[next++]
        cache.set(ip, await lookupIp(ip))
      }
    }),
  )
  const results = peers.map(({ node, ip }) => ({ node, meta: ip ? cache.get(ip) : undefined }))
  return {
    meta: Object.fromEntries(results.flatMap(({ node, meta }) => (meta ? [[String(node.id), meta]] : []))),
    missed: results.flatMap(({ node, meta }) => (meta ? [] : [node.name])),
  }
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
      (!Number.isInteger(patch.traffic_reset_day) ||
        patch.traffic_reset_day < 1 ||
        patch.traffic_reset_day > 31))
  )
    throw new Error('配额设置无效')
  await api(`/api/nodes/${encodeURIComponent(id)}`, requestJson('PUT', patch))
}
