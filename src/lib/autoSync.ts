import { adminNodes, discoverNodes, nodeIps, resumeMeshTasks } from './admin'
import { loadConfig, saveConfig, type MeshSuspension } from './config'
import { readMeta, validCoords } from './geo'
import { withHubLock } from './locks'
import { normalizeAsn } from './mesh'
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
  pausedReason?: MeshSuspension['reason']
}

const syncKey = 'hello-world:auto-sync'

export function meshSyncSignature(nodes: Node[], port: number, meta: MetaMap, suspendedJson = '{}') {
  const peers = nodes.map((node) => {
    const id = String(node.id)
    return [id, node.online, nodeIps(node), meta[id]?.meshPort] as const
  })
  return JSON.stringify([port, suspendedJson, peers.sort(([a], [b]) => a.localeCompare(b))])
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

export async function runAdminAutoSync(
  meta: MetaMap,
  port = 443,
  mapping: Record<string, unknown> = {},
  suspendedJson = '{}',
): Promise<AutoSyncResult> {
  const work = async (): Promise<AutoSyncResult> => {
    const fleet = await adminNodes()
    const [asn, mesh] = await Promise.allSettled([
      fillMissingAsn(fleet, meta),
      resumeMeshTasks(fleet, port, meta, mapping, suspendedJson, { automatic: true }),
    ])
    const failures: string[] = []
    let pausedReason: AutoSyncResult['pausedReason']
    let configPatch = asn.status === 'fulfilled' ? asn.value.patch : undefined
    if (asn.status === 'rejected') failures.push(String(asn.reason))
    if (mesh.status === 'rejected') failures.push(String(mesh.reason))
    else {
      failures.push(...mesh.value.failures)
      if (mesh.value.configPatch) configPatch = { ...configPatch, ...mesh.value.configPatch }
      pausedReason = mesh.value.pausedReason
    }
    return {
      asnUpdated: asn.status === 'fulfilled' ? asn.value.updated : 0,
      meshCreated: mesh.status === 'fulfilled' ? mesh.value.created : 0,
      meshApplied: mesh.status === 'fulfilled' ? mesh.value.applied : 0,
      configPatch,
      ...(failures.length && { failures }),
      ...(pausedReason && { pausedReason }),
    }
  }

  return withHubLock(syncKey, work)
}
