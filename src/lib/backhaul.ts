import { matchMeshNode, matchesMeshPrefix, type Probe } from './mesh'
import { str } from './protocol'
import type { Carrier, Node, NodeMeta } from './types'

export const carriers = ['ct', 'cu', 'cm'] as const
export const carrierName = { ct: '电信', cu: '联通', cm: '移动' }
export type Category = Carrier | 'mesh' | 'international'

export function probeCategory(name: string): Category {
  if (matchesMeshPrefix(name)) return 'mesh'
  if (/电信|china[\s-]*telecom|\b(?:ct|ctnet|chinanet|cn2)\b/i.test(name)) return 'ct'
  if (/联通|unicom|\b(?:cu|cucc|9929)\b/i.test(name)) return 'cu'
  if (/移动|china[\s-]*mobile|\b(?:cm|cmcc|cmi|cmin2)\b/i.test(name)) return 'cm'
  return 'international'
}
export function categoryFor(
  probe: Pick<Probe, 'id' | 'name'>,
  source: Node,
  nodes: Node[],
  mapping: Record<string, unknown>,
): Category {
  return matchMeshNode(probe, source, nodes, mapping) ? 'mesh' : probeCategory(probe.name)
}

export function ipFamily(name: string): 4 | 6 | null {
  if (/ipv[\s-]*6|\bv6\b|\b6\s*via\b/i.test(name)) return 6
  if (/ipv[\s-]*4|\bv4\b/i.test(name)) return 4
  return null
}

export function routeTag(node: Node, meta: NodeMeta | undefined, carrier: Carrier) {
  return (
    meta?.routes?.[carrier] ||
    new RegExp(`\\[\\s*${carrier}\\s*:\\s*([^\\]]+)\\]`, 'i').exec(str(node.public_remark))?.[1].trim() ||
    ''
  )
}

export function backhaulRating(online: boolean, probes: Probe[]) {
  if (!online) return '离线'
  if (!probes.length) return '—'
  const available = probes.flatMap((probe) => (probe.latest === null ? [] : [probe.latest]))
  const maxLoss = Math.max(...probes.map((probe) => probe.loss))
  const average = available.reduce((sum, value) => sum + value, 0) / available.length
  if (
    !available.length ||
    maxLoss >= 5 ||
    probes.some((probe) => probe.band && probe.band[1] - probe.band[0] >= 40)
  )
    return '波动'
  if (average < 60 && maxLoss === 0) return '极佳'
  return average < 170 && maxLoss < 2 ? '优良' : '一般'
}
