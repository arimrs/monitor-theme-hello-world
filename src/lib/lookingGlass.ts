import ipaddr from 'ipaddr.js'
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
