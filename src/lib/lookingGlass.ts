import ipaddr from 'ipaddr.js'
import { requestJson, withTimeout } from './http'
import type { Id } from './types'

export function diagnosticHost(input: string): string | undefined {
  const text = input.trim()
  const ip = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text
  if (
    ip.includes(':') &&
    /^[a-f\d:.]+$/i.test(ip) &&
    (!ip.includes('.') || ipaddr.IPv4.isValidFourPartDecimal(ip.slice(ip.lastIndexOf(':') + 1))) &&
    ipaddr.IPv6.isValid(ip)
  )
    return ipaddr.IPv6.parse(ip).toRFC5952String()
  if (ipaddr.IPv4.isValidFourPartDecimal(text)) return text
  const hostname = text.replace(/\.$/, '')
  const labels = hostname.split('.')
  if (
    hostname.length <= 253 &&
    !/^(?:\d+|0x[\da-f]+)$/i.test(labels.at(-1) ?? '') &&
    labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  )
    return text.toLowerCase()
}

export const liveTasks = {
  ping: 'Ping', tcping: 'TCPing', mtr: 'MTR', traceroute: 'Traceroute', dns: 'DNS',
} as const
export type LiveTask = keyof typeof liveTasks
type LiveRequest = { nodeId: Id; task: LiveTask; target: string; port?: number }
export type LiveResult = Omit<LiveRequest, 'port'> & {
  ok: boolean
  durationMs: number
  command: string
  output: string
  exitCode?: number
  summary?: string
}

export function liveTaskTarget(input: string) {
  if (/\s/.test(input)) return undefined
  const host = diagnosticHost(input)
  if (!host || host.length > 253) return undefined
  if (!ipaddr.isValid(host)) {
    const domain = host.replace(/\.$/, '')
    return domain.includes('.') && !/\.(?:localhost|local|internal|home\.arpa|onion)$/.test(domain)
      ? host : undefined
  }
  const ip = ipaddr.parse(host)
  if (ip.range() !== 'unicast' || host === '168.63.129.16') return undefined
  if (ip instanceof ipaddr.IPv6 && (!ip.match(ipaddr.IPv6.parse('2000::'), 3) ||
    ip.match(ipaddr.IPv6.parse('2001::'), 23) || ip.match(ipaddr.IPv6.parse('3fff::'), 20))) return undefined
  return host
}

export function liveTaskPort(input: string) {
  if (!input) return 443
  const port = Number(input)
  return /^\d{1,5}$/.test(input) && port >= 1 && port <= 65535 ? port : undefined
}

export function isLiveResult(value: unknown): value is LiveResult {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<LiveResult>
  return typeof item.ok === 'boolean' &&
    (typeof item.nodeId === 'string' || typeof item.nodeId === 'number') &&
    typeof item.task === 'string' && Object.hasOwn(liveTasks, item.task) &&
    typeof item.target === 'string' && typeof item.command === 'string' && typeof item.output === 'string' &&
    typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs >= 0 &&
    (item.exitCode === undefined || Number.isInteger(item.exitCode)) &&
    (item.summary === undefined || typeof item.summary === 'string')
}

export async function runLiveTask(request: LiveRequest, parent: AbortSignal) {
  return withTimeout(25_000, async (signal) => {
    let response: Response
    try {
      response = await fetch('/api/lg/run', {
        ...requestJson('POST', request), cache: 'no-store', redirect: 'error', signal,
      })
    } catch (error) {
      if (signal.aborted) throw error
      return undefined
    }
    if ([404, 405, 501].includes(response.status)) return undefined
    const result: unknown = await response.json().catch((error: unknown) => {
      if (signal.aborted) throw error
      return null
    })
    if (response.ok) return isLiveResult(result) ? result : undefined
    if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string')
      throw new Error(result.error)
    if (!result) return undefined
    throw new Error(`任务暂时无法执行（HTTP ${response.status}）`)
  }, parent)
}

export function safeLookingGlassUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const text = value.trim()
  if (/[\s\\\x00-\x1f\x7f]/.test(text)) return
  const address = text.replace(/^https?:\/\//i, '')
  const host = /^(\[[a-f\d:.]+\]|[a-z\d.-]+)(?::\d+)?(?:[/?#]|$)/i.exec(address)?.[1]
  if (!host || !diagnosticHost(host)) return
  if (text === address && !host.includes('.') && !host.startsWith('[') && address[host.length] === ':') return
  try {
    return new URL(text === address ? `https://${address}` : text).href
  } catch {
    return undefined
  }
}

const lgRemark = /\[\s*LG\s*:\s*((?:[^\[\]]|\[[a-f\d:.]+\])*)\]/gi

export function lookingGlassFromRemark(remark = '') {
  for (const [, candidate] of remark.matchAll(lgRemark)) {
    const url = safeLookingGlassUrl(candidate)
    if (url) return url
  }
}

export const remarkWithoutLookingGlass = (remark = '') => remark.replace(lgRemark, '').trim()

export function resolveLookingGlassUrl(id: Id, remark: string | undefined, config: Record<string, unknown>) {
  return (
    (Object.hasOwn(config, String(id)) ? safeLookingGlassUrl(config[String(id)]) : undefined) ??
    lookingGlassFromRemark(remark)
  )
}

export const diagnosticTools = ['ping', 'mtr', 'traceroute', 'iperf3', 'bgp'] as const
type DiagnosticTool = (typeof diagnosticTools)[number]

export function diagnosticCommand(tool: DiagnosticTool, input: string) {
  const host = diagnosticHost(input)
  if (!host) return undefined
  switch (tool) {
    case 'ping':
      return `ping -c 5 ${host}`
    case 'mtr':
      return `mtr -rw -c 10 ${host}`
    case 'traceroute':
      return `traceroute ${host}`
    case 'iperf3':
      return `iperf3 -c ${host}`
    case 'bgp': {
      const address = ipaddr.isValid(host) ? host : `$(getent ahosts ${host} | awk 'NR == 1 {print $1}')`
      return `whois -h whois.cymru.com " -v ${address}"`
    }
  }
}

export function lookingGlassPath(id?: Id | null) {
  return id == null ? '/lg' : `/lg?node=${encodeURIComponent(id)}`
}

export function readPageRoute(pathname: string, search: string) {
  const query = new URLSearchParams(search)
  if (/^\/lg\/?$/.test(pathname)) return { page: 'lg', id: query.get('node') } as const
  const nodeSegment = /^\/node\/([^/]+)\/?$/.exec(pathname)?.[1]
  if (nodeSegment) {
    try {
      const id = decodeURIComponent(nodeSegment)
      return { page: query.get('view') === 'ping' ? 'lg' : 'node', id } as const
    } catch {
      /* A malformed path falls back to the fleet. */
    }
  }
  return { page: 'fleet', id: null } as const
}
