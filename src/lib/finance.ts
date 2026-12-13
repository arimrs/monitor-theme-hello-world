import { jsonObject } from './config'
import { amount, billingMonths, dateDay, DAY, daysUntil, expiresIn, finite, str } from './protocol'
import type { MetaMap, Node, NodeMeta } from './types'

export const cycleLabels: Record<string, string> = {
  monthly: '月付',
  quarterly: '季付',
  semiannual: '半年付',
  yearly: '年付',
  biennial: '两年付',
  triennial: '三年付',
  once: '一次性',
}
const namedDays: Record<string, number> = {
  monthly: 30,
  quarterly: 90,
  semiannual: 180,
  yearly: 365,
  biennial: 730,
  triennial: 1095,
  once: 0,
}

export function currency(value: number, code: string) {
  try {
    return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: code, maximumFractionDigits: 2 }).format(
      value,
    )
  } catch {
    return `${code} ${value.toFixed(2)}`
  }
}
export function ratesFrom(text: string): Record<string, number> {
  return {
    CNY: 1,
    ...Object.fromEntries(
      Object.entries(jsonObject(text)).filter(
        ([code, value]) => /^[A-Z]{3}$/.test(code) && finite(value) && value > 0,
      ),
    ),
  }
}

export function convert(value: number, from: string, to: string, rates: Record<string, number>) {
  if (!finite(value)) return null
  if (from === to) return value
  if (!finite(rates[from]) || !finite(rates[to]) || rates[to] <= 0) return null
  const converted = (value * rates[from]) / rates[to]
  if (finite(converted) && converted !== 0) return converted
  const fallback = value * (rates[from] / rates[to])
  return finite(fallback) ? fallback : finite(converted) ? converted : null
}

export function nodeFinance(
  node: Node,
  meta: NodeMeta | undefined,
  rates: Record<string, number>,
  base: string,
  now?: Date,
) {
  const price = amount(meta?.price ?? node.price)
  const code = (str(meta?.currency) || str(node.currency) || 'CNY').toUpperCase()
  const cycle = str(meta?.billingCycle) || str(node.billing_cycle)
  const months = billingMonths(cycle)
  const customStart = dateDay(meta?.renewDate)
  const customEnd = dateDay(meta?.expireDate)
  const end = customEnd ?? dateDay(node.expires_at)
  const cycleDays =
    customStart !== null && customEnd !== null && customEnd > customStart
      ? (customEnd - customStart) / DAY
      : Object.hasOwn(namedDays, cycle)
        ? namedDays[cycle]
        : finite(months)
          ? Math.round(months * 30.4375)
          : 0
  const days = customEnd !== null ? daysUntil(meta?.expireDate, now) : expiresIn(node, now)
  const fraction = cycleDays > 0 && days !== null ? Math.max(0, Math.min(1, days / cycleDays)) : null
  const remaining = price * (fraction ?? 0)
  const monthly = months > 0 ? price / months : 0
  const dateText = (time: number | null) => (time === null ? '' : new Date(time).toISOString().slice(0, 10))
  const renew = customStart ?? (end !== null && cycleDays > 0 ? end - cycleDays * DAY : null)
  return {
    price,
    code,
    cycle,
    months,
    cycleDays,
    days,
    fraction,
    remaining,
    monthly,
    label: Object.hasOwn(cycleLabels, cycle) ? cycleLabels[cycle] : months > 0 ? `${months} 个月` : '—',
    renew: dateText(renew),
    inferredRenew: customStart === null && renew !== null,
    expire: dateText(end),
    baseRemaining: convert(remaining, code, base, rates),
    cnyRemaining: convert(remaining, code, 'CNY', rates),
    baseMonthly: convert(monthly, code, base, rates),
  }
}

export type Finance = ReturnType<typeof nodeFinance>
export function financeTotals(
  nodes: Node[], meta: MetaMap, rates: Record<string, number>, base: string, ledger?: ReadonlyMap<string, Finance>,
) {
  return nodes.reduce(
    (acc, node) => {
      const finance = ledger?.get(String(node.id)) ?? nodeFinance(node, meta[String(node.id)], rates, base)
      acc.remaining += finance.baseRemaining ?? 0
      acc.monthly += finance.baseMonthly ?? 0
      if (finance.days !== null && finance.days >= 0 && finance.days <= 7) acc.ending++
      if ((finance.baseRemaining === null || finance.baseMonthly === null) && finance.price > 0) acc.missingRates++
      return acc
    },
    { remaining: 0, monthly: 0, ending: 0, missingRates: 0 },
  )
}

export const expiryLabel = (days: number | null) =>
  days === null
    ? '无到期日'
    : days < 0
      ? `已过期 ${Math.abs(days)} 天`
      : days === 0
        ? '今天到期'
        : `${days} 天后到期`
