import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompareDrawer } from '../../components/CompareDrawer'
import { buildSnapshot } from '../../components/FleetTools'
import { parseNodes } from '../protocol'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convert, currency, expiryLabel, financeTotals, nodeFinance, ratesFrom } from '../finance'
import type { Node } from '../types'

const node: Node = {
  id: 1,
  name: 'A',
  online: true,
  metrics: null,
  price: 30,
  currency: 'USD',
  billing_cycle: 'monthly',
  expires_in: 15,
  expires_at: '2026-11-30',
}
const rates = ratesFrom('{"USD":7.25,"EUR":7.85,"JPY":0.048}')
const fixed = new Date(2026, 10, 15, 15)
const value = (days: number | null) => nodeFinance({ ...node, expires_in: days }, undefined, rates, 'CNY', fixed)

test('monthly remaining value and FX amount follow hub clock, not the browser clock', () => {
  const data = nodeFinance(node, undefined, rates, 'EUR', new Date(2026, 1, 17))
  assert.equal(data.remaining, 15)
  assert.equal(data.baseRemaining, (15 * 7.25) / 7.85)
  assert.equal(data.cnyRemaining, 108.75)
  assert.equal(data.monthly, 30)
  assert.equal(data.renew, '2026-10-31')
  assert.equal(data.inferredRenew, true)
})

test('custom dates use exact cycle days across leap day and take priority over the hub count', () => {
  const now = new Date(2028, 1, 17)
  const data = nodeFinance(
    node,
    { renewDate: '2028-02-01', expireDate: '2028-03-04', price: 64, currency: 'CNY' },
    rates,
    'CNY',
    now,
  )
  assert.equal(data.cycleDays, 32)
  assert.equal(data.days, 16)
  assert.equal(data.remaining, 32)
  assert.equal(data.inferredRenew, false)
})

test('cycles implement exact fixed day counts and custom months rounded at the end', () => {
  const days = (billing_cycle: string) =>
    nodeFinance({ ...node, billing_cycle }, undefined, rates, 'CNY', fixed).cycleDays
  assert.deepEqual(
    ['monthly', 'quarterly', 'semiannual', 'yearly', 'biennial', 'triennial', 'once', '60m'].map(days),
    [30, 90, 180, 365, 730, 1095, 0, Math.round(60 * 30.4375)],
  )
  const once = nodeFinance({ ...node, billing_cycle: 'once' }, undefined, rates, 'CNY', fixed)
  assert.equal(once.monthly, 0)
  assert.equal(once.fraction, null)
})

test('overlong and expired balances clamp, and missing expiry is distinct from today', () => {
  assert.equal(value(130).remaining, 30)
  assert.equal(value(-3).remaining, 0)
  assert.equal(value(0).fraction, 0)
  assert.equal(value(null).fraction, null)
  assert.equal(expiryLabel(null), '无到期日')
  assert.equal(expiryLabel(0), '今天到期')
  assert.equal(expiryLabel(-2), '已过期 2 天')
})

test('invalid custom dates and amounts cannot propagate NaN into summaries', () => {
  const data = nodeFinance(node, { price: NaN, expireDate: '2111-00-00' }, rates, 'CNY', fixed)
  assert.equal(data.price, 0)
  assert.equal(data.days, 15)
  assert.equal(data.baseRemaining, 0)
  assert.equal(convert(15, 'CAD', 'USD', rates), null)
  assert.equal(convert(15, 'CAD', 'CAD', rates), 15)
  assert.deepEqual(ratesFrom('{"JPY":0,"GBP":"x","EUR":7.5,"abc":2}'), { CNY: 1, EUR: 7.5 })
})

test('finance totals use the supplied group, count today and warn when FX rates are missing', () => {
  const nodes = [
    { ...node, id: 1, expires_in: 0 },
    { ...node, id: 2, expires_in: 7 },
    { ...node, id: 3, expires_in: -1, currency: 'GBP' },
    { ...node, id: 4, expires_in: null, price: 0 },
  ]
  const totals = financeTotals(nodes, { '2': { price: 60 } }, rates, 'CNY')
  assert.equal(totals.remaining, 14 * 7.25)
  assert.equal(totals.monthly, 90 * 7.25)
  assert.equal(totals.ending, 2)
  assert.equal(totals.missingRates, 1)
  assert.equal(financeTotals(nodes.slice(0, 1), {}, rates, 'CNY').ending, 1)
})

test('currency displays zh-CN currency conventions and tolerates legacy codes', () => {
  assert.equal(
    currency(7.5, 'USD'),
    new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(7.5),
  )
  assert.equal(currency(7.5, 'legacy'), 'legacy 7.50')
})

test('FX conversion handles intermediate overflow and unrepresentable totals', () => {
  assert.equal(convert(1e308, 'A', 'B', { A: 2, B: 2 }), 1e308)
  assert.equal(convert(1e308, 'A', 'B', { A: 2, B: 1 }), null)
  assert.equal(convert(Infinity, 'A', 'A', {}), null)
})

test('visitor comparison and snapshot suppress billing from a populated finance ledger', () => {
  const nodes = parseNodes({ nodes: [1, 2].map(id => ({
    id, online: true, price: 789123, expires_at: '2099-12-17', billing_cycle: 'monthly',
    metrics: { price: 789123, cpu: 7 }, cpu_name: { price: 789123 },
  })) })
  const data = { nodes, ledger: new Map(nodes.map(n => [String(n.id), nodeFinance(n, {}, {}, 'CNY')])),
    probes: new Map(), links: [], meta: {}, mapping: {}, canShowFinance: false, canShowExpiry: false }
  const snapshot = JSON.stringify(buildSnapshot(data))
  const html = renderToStaticMarkup(createElement(CompareDrawer, { data, ids: ['1', '2'], close() {}, toggle() {} }))
  assert.doesNotMatch(snapshot, /finance|789123|2099-12-17/)
  assert.doesNotMatch(html, /789,?123|2099-12-17/)
  const prices = JSON.stringify(buildSnapshot({ ...data, canShowFinance: true }))
  const dates = JSON.stringify(buildSnapshot({ ...data, canShowExpiry: true }))
  assert.match(prices, /789123/)
  assert.doesNotMatch(prices, /2099-12-17|"expire"|"renew"/)
  assert.match(dates, /2099-12-17/)
  assert.doesNotMatch(dates, /789123|monthly/)
  assert.equal(financeTotals([{ ...nodes[0], price: undefined }], {}, {}, 'CNY', data.ledger).monthly, 789123)
})
