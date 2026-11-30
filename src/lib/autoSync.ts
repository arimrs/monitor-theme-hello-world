import { adminNodes, discoverNodes, nodeIps, provisionMesh } from './admin'
import { jsonObject, loadConfig, saveConfig } from './config'
import { readMeta, validCoords } from './geo'
import { withHubLock } from './locks'
import { matchMeshNode, normalizeAsn } from './mesh'
import { isId } from './protocol'
import type { Config, MetaMap, Node } from './types'

export function nodesMissingAsn(nodes: Node[], meta: MetaMap) {
  return nodes.filter((node) => {
    const item = meta[String(node.id)]
    const hasAsn = Boolean(normalizeAsn(item?.asn))
    const hasCoords = item?.lat !== undefined && item?.lng !== undefined && validCoords(item.lat, item.lng)
    return !hasAsn || !hasCoords
  })
}

export type AutoSyncResult = {
  asnUpdated: number
  meshCreated: number
  meshApplied: number
  configPatch?: Partial<Config>
  failures?: string[]
}

const syncKey = 'hello-world:auto-sync'

export function meshSyncSignature(nodes: Node[], port: number, meta: MetaMap) {
  const peers = nodes.map((node) => {
    const id = String(node.id)
    return [id, node.online, nodeIps(node), meta[id]?.meshPort] as const
  })
  return JSON.stringify([port, peers.sort(([a], [b]) => a.localeCompare(b))])
}

async function fillMissingAsn(fleet: Node[], meta: MetaMap) {
  if (!nodesMissingAsn(fleet, meta).length) return { updated: 0 }
  const { site } = await loadConfig()
  const missing = nodesMissingAsn(fleet, readMeta(site.nodeMetaJson))
  if (!missing.length) return { updated: 0 }
  const discovered = await discoverNodes(missing)
  const entries = Object.entries(discovered.meta)
  if (!entries.length) return { updated: 0 }

  let updated = 0
  const patch = await saveConfig((site) => {
    const next = readMeta(site.nodeMetaJson)
    for (const [id, fields] of entries) {
      const current = next[id] ?? {}
      const canMarkIp = !current.city && current.lat === undefined && current.lng === undefined
      const merged = {
        ...current,
        asn: normalizeAsn(current.asn) ? current.asn : fields.asn,
        asnOrg: current.asnOrg || fields.asnOrg,
        city: current.city || fields.city,
        lat: current.lat ?? fields.lat,
        lng: current.lng ?? fields.lng,
        geoSource: current.geoSource ?? (canMarkIp ? fields.geoSource : undefined),
      }
      if (JSON.stringify(merged) === JSON.stringify(current)) continue
      next[id] = merged
      updated++
    }
    return updated ? { nodeMetaJson: JSON.stringify(next) } : {}
  })
  return { updated, patch: updated ? patch : undefined }
}

async function rescueProbeMappings(
  fleet: Node[],
  matched: Awaited<ReturnType<typeof provisionMesh>>['matchedByIp'],
  mapping: Record<string, unknown>,
) {
  const hasMapping = (values: Record<string, unknown>, id: string, name: string) =>
    isId(values[id]) || isId(values[name])
  const candidates = matched.filter(({ task, targetId }) => {
    const probe = { id: String(task.id), name: task.name }
    if (hasMapping(mapping, probe.id, probe.name)) return false
    const consumer = fleet.find((peer) => String(peer.id) !== String(targetId))
    return consumer && String(matchMeshNode(probe, consumer, fleet, mapping)?.id) !== String(targetId)
  })
  if (!candidates.length) return
  return saveConfig((site) => {
    const next = jsonObject(site.meshProbeMappingJson)
    let changed = false
    for (const { task, targetId } of candidates) {
      const id = String(task.id)
      if (hasMapping(next, id, task.name)) continue
      next[id] = String(targetId)
      changed = true
    }
    return changed ? { meshProbeMappingJson: JSON.stringify(next) } : {}
  })
}

export async function runAdminAutoSync(
  meta: MetaMap,
  port = 443,
  mapping: Record<string, unknown> = {},
): Promise<AutoSyncResult> {
  const work = async (): Promise<AutoSyncResult> => {
    const fleet = await adminNodes()
    if (!fleet.length) return { asnUpdated: 0, meshCreated: 0, meshApplied: 0 }

    const [asn, mesh] = await Promise.allSettled([
      fillMissingAsn(fleet, meta),
      provisionMesh(fleet, port, meta),
    ])
    const failures: string[] = []
    let configPatch = asn.status === 'fulfilled' ? asn.value.patch : undefined
    if (asn.status === 'rejected') failures.push(String(asn.reason))
    if (mesh.status === 'rejected') failures.push(String(mesh.reason))
    else {
      failures.push(...mesh.value.failures)
      try {
        const patch = await rescueProbeMappings(fleet, mesh.value.matchedByIp, mapping)
        if (patch && Object.keys(patch).length) configPatch = { ...configPatch, ...patch }
      } catch (error) {
        failures.push(String(error))
      }
    }
    return {
      asnUpdated: asn.status === 'fulfilled' ? asn.value.updated : 0,
      meshCreated: mesh.status === 'fulfilled' ? mesh.value.created : 0,
      meshApplied: mesh.status === 'fulfilled' ? mesh.value.applied : 0,
      configPatch,
      ...(failures.length && { failures }),
    }
  }

  return withHubLock(syncKey, work)
}
