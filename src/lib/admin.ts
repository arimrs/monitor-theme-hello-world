import ipaddr from 'ipaddr.js'
import { fetchMe, isMeAdmin } from './api'
import { probeCategory } from './backhaul'
import { getSiteConfig, jsonObject, parseMeshSuspension, positiveId, saveConfig, type MeshSuspension } from './config'
import { counterKeys, validBytes, trafficModes, type TrafficPatch, type QuotaPatch } from './traffic'
import { api, HttpError, requestJson, withTimeout } from './http'
import { withHubLock } from './locks'
import { managedMeshName, matchMeshNode, meshTaskName, normalizeAsn } from './mesh'
import { validCoords } from './geo'
import { canonicalCycle, finite, parseNodes, str, validPort } from './protocol'
import { record } from './schema.mjs'
import type { Config, MetaMap, Node, NodeMeta } from './types'

export async function adminNodes() {
  const payload = record(await api<unknown>('/api/nodes'))
  const admin = payload.admin === undefined ? isMeAdmin(await fetchMe()) : payload.admin === true
  if (!admin) throw new Error('需要以管理员身份重新登录')
  return parseNodes(payload)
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
type MeshOptions = { syncPorts?: boolean; mapping?: Record<string, unknown> }
type MeshResult = {
  created: number
  applied: number
  skipped: number
  failures: string[]
  matchedByIp: { task: Task; targetId: number }[]
  configPatch?: Partial<Config>
  pausedReason?: MeshSuspension['reason']
}
const meshLock = 'hello-world:mesh-provision'
const probeLimit = 64

export async function getTasks(): Promise<Task[]> {
  const { tasks } = record(await api<unknown>('/api/ping-tasks'))
  if (!Array.isArray(tasks)) throw new Error('Hub 返回的探针任务数据无效')
  const seen = new Set<number>()
  return tasks.map((raw) => {
    const { id, name, target, interval, nodes, auto_join } = record(raw)
    if (!positiveId(id) || seen.has(id) || typeof name !== 'string' || typeof target !== 'string' ||
      !finite(interval) || !Array.isArray(nodes) || !nodes.every(positiveId) ||
      (auto_join !== undefined && typeof auto_join !== 'boolean')) throw new Error('Hub 返回的探针任务数据无效')
    seen.add(id)
    return { id, name, target, interval, nodes, ...(auto_join !== undefined && { auto_join }) }
  })
}

export type HubTheme = {
  short: string
  name: string
  description: string
  version: string
  author: string
  url: string
  selected: boolean
  builtin: boolean
  preview: boolean
}

const validThemeShort = (short: string) => /^[\w-]+$/.test(short)

export async function getInstalledThemes(signal?: AbortSignal): Promise<HubTheme[]> {
  const { themes } = record(await withTimeout(15_000, (request) => api<unknown>('/api/themes', { signal: request }), signal))
  if (!Array.isArray(themes)) throw new Error('Hub 返回的主题列表无效')
  return themes.flatMap((raw) => {
    const theme = record(raw)
    const short = str(theme.short)
    if (!validThemeShort(short)) return []
    return [{
      short,
      name: str(theme.name) || short,
      description: str(theme.description),
      version: str(theme.version),
      author: str(theme.author),
      url: str(theme.url),
      selected: theme.selected === true,
      builtin: theme.builtin === true,
      preview: theme.preview === true,
    }]
  })
}

const fleetIds = (nodes: Node[]) => nodes.map(({ id }) => Number(id)).filter(positiveId)

function mappedPeer(task: Task, mapping: Record<string, unknown>) {
  for (const key of [String(task.id), task.name]) {
    if (!Object.hasOwn(mapping, key)) continue
    const value = mapping[key]
    const id = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value
    if (positiveId(id)) return id
  }
}

function isOwnedMeshTask(nodes: Node[], task: Task) {
  const name = task.name.trim()
  const managed = managedMeshName.exec(name)
  if (managed && positiveId(Number(managed[1]))) return true
  return nodes.some((node) => meshTaskName(node.name).toLowerCase() === name.toLowerCase())
}

export function identifyThemeMeshTasks(nodes: Node[], tasks: Task[], mapping: Record<string, unknown>) {
  const ids = new Set(fleetIds(nodes))
  return tasks.filter((task) => {
    if (isOwnedMeshTask(nodes, task)) return true
    const peer = mappedPeer(task, mapping)
    return peer !== undefined && ids.has(peer)
  })
}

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
  const valid = nodes.filter((node) => positiveId(Number(node.id)))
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
    const mapped = options?.mapping && mappedPeer(task, options.mapping)
    if (mapped !== undefined && byId.has(mapped)) {
      byId.get(mapped)!.tasks.push(task)
      continue
    }
    const legacy = uniqueMatch(peers, (peer) => peer.legacyName === name.toLowerCase())
    if (legacy) {
      legacy.tasks.push(task)
      continue
    }
    // A known carrier or international measurement is only reused by explicit mapping.
    const category = probeCategory(name)
    if (category === 'ct' || category === 'cu' || category === 'cm' || /\b(?:international|telecom|mobile)\b|国际/i.test(name))
      continue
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
      if (count >= probeLimit) {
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

async function applyMeshAssignments(additions: Map<number, Task[]>, assigned: Map<number, Set<number>>) {
  let applied = 0
  const failures: string[] = []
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
  return { applied, failures }
}

async function provisionMeshUnlocked(
  nodes: Node[], port: number, nodeMeta?: MetaMap, options?: MeshOptions, persistMappings = false,
): Promise<MeshResult> {
  const { planned, skipped, assigned, matchedByIp } = meshPlan(
    nodes,
    await getTasks(),
    port,
    nodeMeta,
    options,
  )
  const configPatch = persistMappings ? await saveMeshMappings(nodes, planned, matchedByIp, options?.mapping ?? {}) : undefined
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
        for (const id of item.consumerIds) assigned.get(id)?.add(item.task.id)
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
  const assignments = await applyMeshAssignments(additions, assigned)
  return {
    created, applied: applied + assignments.applied, skipped: skipped.length,
    failures: [...failures, ...assignments.failures], matchedByIp, configPatch,
  }
}

export async function provisionMesh(nodes: Node[], port: number, nodeMeta?: MetaMap, options?: MeshOptions) {
  return withHubLock(meshLock, () => provisionMeshUnlocked(nodes, port, nodeMeta, options))
}

async function saveMeshMappings(
  nodes: Node[], planned: PlannedTask[], matched: { task: Task; targetId: number }[], mapping: Record<string, unknown>,
) {
  const assignedByPlan = new Set(planned.filter(({ consumerIds }) => consumerIds.length).map(({ task }) => task?.id))
  const candidates = matched.filter(({ task, targetId }) => {
    if (mappedPeer(task, mapping) !== undefined) return false
    if (assignedByPlan.has(task.id)) return true
    const consumer = nodes.find((node) => task.nodes.includes(Number(node.id)) && Number(node.id) !== targetId)
    return consumer && String(matchMeshNode({ id: String(task.id), name: task.name }, consumer, nodes, mapping)?.id) !== String(targetId)
  })
  if (!candidates.length) return
  const patch = await saveConfig((site) => {
    const next = jsonObject(site.meshProbeMappingJson)
    for (const { task, targetId } of candidates) {
      if (mappedPeer(task, next) === undefined) next[task.id] = String(targetId)
    }
    const meshProbeMappingJson = JSON.stringify(next)
    return meshProbeMappingJson === site.meshProbeMappingJson ? {} : { meshProbeMappingJson }
  })
  if (Object.keys(patch).length) return patch
}

function checkedSuspension(value: string) {
  const snapshot = parseMeshSuspension(value)
  if (!snapshot && !/^\s*\{\s*\}\s*$/.test(value)) throw new Error('Hub 的互测托管状态无效，请检查主题设置')
  return snapshot
}

async function suspendMeshTasksUnlocked(nodes: Node[], mapping: Record<string, unknown>, reason: MeshSuspension['reason']) {
  const tasks = await getTasks()
  let toDelete: Task[] = []
  let toUnassign: Task[] = []
  let effectiveMapping = mapping
  let snapshotJson = '{}'
  const savedIds = new Set<number>()
  // Persist the recovery state before deleting owned [MESH] tasks or unassigning mapped probes.
  await saveConfig((site) => {
    const previous = checkedSuspension(site.meshSuspendedJson)
    const snapshot = { ...previous?.tasks }
    effectiveMapping = { ...mapping, ...jsonObject(site.meshProbeMappingJson) }
    const managed = new Set(identifyThemeMeshTasks(nodes, tasks, effectiveMapping))
    toDelete = tasks.filter((task) => managed.has(task) && isOwnedMeshTask(nodes, task))
    const deleteIds = new Set(toDelete.map((task) => task.id))
    toUnassign = tasks.filter((task) =>
      !deleteIds.has(task.id) && (managed.has(task) || Object.hasOwn(snapshot, task.id)) &&
      (task.nodes.length > 0 || task.auto_join))
    const autoJoin = new Set(previous?.autoJoin)
    for (const task of toDelete) {
      autoJoin.delete(task.id)
      delete snapshot[task.id]
    }
    for (const task of toUnassign) {
      if (task.auto_join) autoJoin.add(task.id)
      snapshot[task.id] = [...new Set([...(snapshot[task.id] ?? []), ...task.nodes])]
    }
    snapshotJson = JSON.stringify({ paused: true, reason, tasks: snapshot, ...(autoJoin.size && { autoJoin: [...autoJoin] }) } satisfies MeshSuspension)
    for (const id of Object.keys(snapshot)) savedIds.add(Number(id))
    return snapshotJson === site.meshSuspendedJson ? {} : { meshSuspendedJson: snapshotJson }
  })
  const configPatch = { meshSuspendedJson: snapshotJson }
  let suspendedTasks = 0
  let unassignedNodes = 0
  const failures: string[] = []
  for (const task of toDelete) {
    try {
      await api(`/api/ping-tasks/${task.id}`, { method: 'DELETE' })
      suspendedTasks++
      unassignedNodes += task.nodes.length
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) {
        suspendedTasks++
        continue
      }
      failures.push(`${task.name}：${(error as Error).message}`)
    }
  }
  for (const task of toUnassign) {
    try {
      await api('/api/ping-tasks', requestJson('POST', { ...task, nodes: [], auto_join: false, base: task.nodes }))
      suspendedTasks++
      unassignedNodes += task.nodes.length
    } catch (error) {
      failures.push(`${task.name}：${(error as Error).message}`)
    }
  }
  if (!failures.length) {
    try {
      const current = await getTasks()
      const managed = new Set(identifyThemeMeshTasks(nodes, current, effectiveMapping))
      for (const task of current) {
        if (managed.has(task) && isOwnedMeshTask(nodes, task)) {
          failures.push(`${task.name}：未能移除，请重试暂停`)
        } else if ((managed.has(task) || savedIds.has(task.id)) && (task.nodes.length || task.auto_join)) {
          failures.push(`${task.name}：仍有分配，请重试暂停`)
        }
      }
    } catch (error) {
      failures.push(`无法验证探针状态：${(error as Error).message}`)
    }
  }
  return { suspendedTasks, unassignedNodes, failures, configPatch }
}

export function suspendMeshTasks(nodes: Node[], mapping: Record<string, unknown>, reason: MeshSuspension['reason']) {
  return withHubLock(meshLock, () => suspendMeshTasksUnlocked(nodes, mapping, reason))
}

const emptyMeshResult = (pausedReason?: MeshSuspension['reason']): MeshResult => ({
  created: 0, applied: 0, skipped: 0, failures: [], matchedByIp: [],
  ...(pausedReason && { pausedReason }),
})

async function resumeMeshTasksUnlocked(
  nodes: Node[], port: number, meta: MetaMap, mapping: Record<string, unknown>, snapshot: MeshSuspension,
) {
  if (!fleetIds(nodes).length && Object.keys(snapshot.tasks).length)
    throw new Error('未获取到节点，已保留互测恢复记录，请稍后重试')
  const savedAssignments = Object.entries(snapshot.tasks)
  const tasks = savedAssignments.length ? await getTasks() : []
  const byId = new Map(tasks.map((task) => [String(task.id), task]))
  const assigned = new Map(fleetIds(nodes).map((id) => [id, new Set(
    tasks.filter((task) => task.nodes.includes(id)).map((task) => task.id),
  )]))
  const additions = new Map<number, Task[]>()
  let skipped = 0
  for (const [taskId, consumers] of savedAssignments) {
    const task = byId.get(taskId)
    if (!task) continue
    for (const id of consumers) {
      const current = assigned.get(id)
      if (!current || current.has(task.id)) continue
      const pending = additions.get(id) ?? []
      if (current.size + pending.length >= probeLimit) {
        skipped++
        continue
      }
      pending.push(task)
      additions.set(id, pending)
    }
  }
  const restored = await applyMeshAssignments(additions, assigned)
  if (restored.failures.length) return { ...emptyMeshResult(), ...restored, skipped }
  if (snapshot.autoJoin?.length) {
    const restore = new Set(snapshot.autoJoin)
    for (const task of await getTasks()) {
      if (restore.has(task.id) && !task.auto_join) {
        await api('/api/ping-tasks', requestJson('POST', { ...task, auto_join: true, base: task.nodes }))
      }
    }
  }
  const provisioned = await provisionMeshUnlocked(nodes, port, meta, { mapping }, true)
  const cleared = provisioned.failures.length ? undefined : await saveConfig({ meshSuspendedJson: '{}' })
  const configPatch = cleared ? { ...provisioned.configPatch, ...cleared } : provisioned.configPatch
  return {
    ...provisioned, configPatch, applied: provisioned.applied + restored.applied, skipped: provisioned.skipped + skipped,
  }
}

export function resumeMeshTasks(
  nodes: Node[], port: number, meta: MetaMap, mapping: Record<string, unknown>, suspendedJson: string,
  options?: { automatic?: boolean; provisionOnly?: boolean; syncPorts?: boolean },
) {
  return withHubLock(meshLock, async () => {
    const site = await getSiteConfig()
    const current = site.meshSuspendedJson
    const snapshot = checkedSuspension(current)
    const configPatch: Partial<Config> | undefined = current !== suspendedJson ? { meshSuspendedJson: current } : undefined
    const effectiveMapping = { ...mapping, ...jsonObject(site.meshProbeMappingJson) }
    const result = async () => {
      if (!snapshot?.paused) {
        if (!nodes.length) return emptyMeshResult()
        return provisionMeshUnlocked(nodes, port, meta, { syncPorts: options?.syncPorts, mapping: effectiveMapping }, true)
      }
      if (options?.automatic && snapshot.reason === 'manual') return emptyMeshResult('manual')
      if (options?.provisionOnly) throw new Error('请先恢复互测，再部署或校准任务')
      if (snapshot.reason === 'theme-switch') {
        const themes = await getInstalledThemes().catch((error: unknown) => {
          if (error instanceof HttpError && [404, 405].includes(error.status)) return undefined
          throw error
        })
        if (themes) {
          const selected = themes.find((theme) => theme.selected)
          if (!selected) throw new Error('无法确认 Hub 当前使用的主题')
          if (selected.short.toLowerCase() !== 'hello-world') {
            if (options?.automatic) return emptyMeshResult('theme-switch')
            throw new Error('请先在 Hub 选用 Hello World，再恢复互测')
          }
        }
      }
      return resumeMeshTasksUnlocked(nodes, port, meta, effectiveMapping, snapshot)
    }
    const outcome = await result()
    return { ...outcome, configPatch: outcome.configPatch ? { ...configPatch, ...outcome.configPatch } : configPatch }
  })
}

export class ThemeSwitchError extends Error {
  constructor(message: string, readonly configPatch: Partial<Config>) {
    super(message)
  }
}

export function switchHubTheme(targetShort: string, nodes: Node[], mapping: Record<string, unknown>) {
  if (!validThemeShort(targetShort) || targetShort.toLowerCase() === 'hello-world')
    return Promise.reject(new Error('请选择有效的其他主题'))
  return withHubLock(meshLock, async () => {
    const summary = await suspendMeshTasksUnlocked(nodes, mapping, 'theme-switch')
    if (summary.failures.length)
      throw new ThemeSwitchError(`互测暂停未完成，主题切换已停止：${summary.failures.join('；')}`, summary.configPatch)
    try {
      await api('/api/settings', requestJson('PUT', { theme: targetShort }))
    } catch (error) {
      throw new ThemeSwitchError(`无法切换主题：${(error as Error).message}`, summary.configPatch)
    }
    return summary
  })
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
