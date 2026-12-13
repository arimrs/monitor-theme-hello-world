import assert from 'node:assert/strict'
import { test } from 'node:test'
import manifest from '../../../theme.json'
import pkg from '../../../package.json'
import {
  applyConfigPatch,
  defaults,
  billingVisibility,
  displayConfig,
  jsonObject,
  mediaUrl,
  fields,
  initialConfig,
  loadConfig,
  localPrefs,
  parseMeshSuspension,
  resolveTone,
  saveConfig,
  saveLocal,
  selectConfig,
  storageKey,
} from '../config'
import { fits, validateManifest } from '../schema.mjs'

test('complete manifest follows the hub contract and declares every editable setting exactly once', () => {
  assert.deepEqual(validateManifest(manifest), [])
  assert.equal(manifest.short, 'hello-world')
  assert.equal(manifest.version, pkg.version)
  assert.equal(defaults.globeMode, 'raster-globe')
  assert.equal(defaults.globeAutoRotate, true)
  assert.equal(defaults.accentPreset, 'emerald')
  assert.equal(defaults.auroraPreset, 'emerald')
  assert.equal(defaults.liquidGlassEnabled, true)
  assert.equal(defaults.glassBlur, 20)
  assert.equal(defaults.glassOpacity, 76)
  assert.equal(defaults.glassSaturation, 155)
  assert.equal(defaults.liquidRefraction, true)
  assert.equal(defaults.rasterOverlayIntensity, 0)
  assert.equal(manifest.config.filter((field) => field.type === 'title').length, 5)
  assert.equal(fields.length, 42)
  assert.equal(defaults.meshProbePort, 443)
  assert.equal(defaults.meshSuspendedJson, '{}')
  assert.equal(defaults.trafficLedgerJson, '{}')
  assert.equal(defaults.routeHopsJson, '{}')
  assert.equal(defaults.cardLatencyRulesText, '')
  assert.equal(fields.find((field) => field.key === 'cardLatencyRulesText')?.type, 'text')
  assert.equal(Object.keys(defaults).length, fields.length)
  for (const field of fields) assert.ok(fits(field, defaults[field.key as keyof typeof defaults]))
})

test('billing is private by default and only Hub config can grant public visibility', async (t) => {
  assert.equal(defaults.showFinanceBar, true)
  assert.equal(defaults.publicShowFinance, false)
  assert.equal(defaults.publicShowExpiry, false)
  const forged = {
    showFinanceBar: false, publicShowFinance: true, publicShowExpiry: true, globeAutoRotate: false,
    meshSuspendedJson: '{"paused":true,"reason":"manual","tasks":{"7":[1]}}',
  }
  const cache = new Map([[storageKey, JSON.stringify(forged)], ['hello-world:last-site', JSON.stringify(forged)]])
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => cache.get(key), setItem: (key: string, value: string) => cache.set(key, value) },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  assert.deepEqual(localPrefs(), { globeAutoRotate: false })
  assert.deepEqual(initialConfig(), { ...defaults, globeAutoRotate: false })
  assert.deepEqual(selectConfig(forged, 'local'), { globeAutoRotate: false })
  assert.deepEqual(applyConfigPatch(forged, { ...forged, footerText: 'demo' }, 'local'), {
    globeAutoRotate: false, footerText: 'demo',
  })
  saveLocal(forged)
  assert.deepEqual(JSON.parse(cache.get(storageKey)!), { globeAutoRotate: false })
  const suspension = '{"paused":true,"reason":"theme-switch","tasks":{"8":[2]}}'
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    publicShowExpiry: true, showFinanceBar: false, meshSuspendedJson: suspension,
  }))
  const { site, config } = await loadConfig()
  assert.equal(config.publicShowFinance, false)
  assert.equal(config.publicShowExpiry, true)
  assert.equal(config.showFinanceBar, false)
  assert.equal(config.meshSuspendedJson, suspension)
  assert.equal(applyConfigPatch(site, { publicShowFinance: true }).publicShowFinance, true)
})

test('suspension accepts only positive safe integer task and node IDs with no prototype keys', () => {
  assert.deepEqual(parseMeshSuspension('{"paused":true,"reason":"manual","tasks":{"12":[1,1,2]}}'), {
    paused: true, reason: 'manual', tasks: { 12: [1, 2] },
  })
  for (const tasks of ['[]', 'null', '{"__proto__":[1]}', '{"constructor":[1]}', '{"01":[1]}',
    '{"0":[1]}', '{"-1":[1]}', '{"9007199254740992":[1]}', '{"1":[9007199254740992]}',
    '{"1":[0]}', '{"1":[1.5]}', '{"1":["2"]}', '{"1":{"0":2}}']) {
    assert.equal(parseMeshSuspension(`{"paused":true,"reason":"theme-switch","tasks":${tasks}}`), undefined)
  }
  for (const value of ['{}', 'unreadable', '{"paused":"true","reason":"manual","tasks":{}}',
    '{"paused":true,"reason":"arbitrary","tasks":{}}', '{"paused":true,"reason":"manual","tasks":{},"__proto__":{}}']) {
    assert.equal(parseMeshSuspension(value), undefined)
  }
})

test('schema rejects malformed defaults, ranges, duplicated keys and unsupported fields', () => {
  const cloned = structuredClone(manifest)
  const field = cloned.config.find((field) => field.key === 'glassBlur' && typeof field.min === 'number')
  assert.ok(field && typeof field.default === 'number')
  field.default = 999
  cloned.config.push({ ...field, max: 1 })
  cloned.config.push({ type: 'html', key: 'bad', label: '测试', default: '<foo>', help: '示例' })
  const errors = validateManifest(cloned)
  assert.ok(errors.some((error) => error.includes('默认值')))
  assert.ok(errors.some((error) => error.includes('重复')))
  assert.ok(errors.some((error) => error.includes('范围')))
  assert.ok(errors.some((error) => error.includes('类型无效')))
  assert.ok(validateManifest({ ...cloned, short: '../a' }).length > errors.length)
})

test('saved values are accepted only if types, ranges and select membership match', () => {
  assert.deepEqual(
    selectConfig({
      glassBlur: 37,
      themeMode: 'invalid',
      glassOpacity: '50',
      showGlobe: false,
      footerText: '文字',
      routeHopsJson: '{"1->2":[]}',
      deprecated: 1,
    }),
    { showGlobe: false, footerText: '文字', routeHopsJson: '{"1->2":[]}' },
  )
  assert.deepEqual(selectConfig(null), {})
  for (const meshProbePort of [0, 65536, 443.5, '443']) assert.deepEqual(selectConfig({ meshProbePort }), {})
  assert.deepEqual(selectConfig({ meshProbePort: 65535 }), { meshProbePort: 65535 })
  assert.deepEqual(selectConfig({ glassBlur: 4, bgDim: 85, meshRefreshSec: 300 }), {
    glassBlur: 4,
    bgDim: 85,
    meshRefreshSec: 300,
  })
})

test('config save reads raw state, removes defaults and preserves future or unknown keys', async (t) => {
  const calls: { path: string; init?: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    calls.push({ path, init })
    return init?.method === 'PUT'
      ? new Response('{"ok":true}')
      : new Response('{"themeMode":"dark","bgDim":17,"future":4,"alertEnabled":true}')
  })
  await saveConfig({ themeMode: defaults.themeMode, alertEnabled: false, glassBlur: 22 })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].path, '/api/themes/hello-world/config')
  assert.equal(calls[0].init?.method, undefined)
  assert.equal(calls[1].init?.method, 'PUT')
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { bgDim: 17, future: 4, glassBlur: 22 })
  assert.throws(() => applyConfigPatch({}, { glassBlur: 3 }))
})

test('card rules settings persist as manifest text and reset to defaults', () => {
  const settings = {
    cardLatencyRulesText: '香港=HKG\n德国=19',
  }
  assert.deepEqual(selectConfig(settings), settings)
  assert.deepEqual(applyConfigPatch({}, settings), settings)
  assert.deepEqual(applyConfigPatch(settings, { cardLatencyRulesText: '' }), {})
  assert.deepEqual(selectConfig({ cardLatencyRulesText: ['HKG'] }), {})
})

test('loadConfig tolerates both unavailable endpoints and invalid saved values', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>bad gateway</html>', { status: 502 }))
  assert.deepEqual((await loadConfig()).site, defaults)
  t.mock.restoreAll()
  t.mock.method(globalThis, 'fetch', async () => new Response('{"themeMode":"system","glassBlur":-1}'))
  assert.deepEqual((await loadConfig()).site, { ...defaults, themeMode: 'system' })
})

test('PUT errors keep the actual text in the rejected result', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) =>
    init.method === 'PUT' ? new Response('请先安装这个主题', { status: 400 }) : new Response('{}'),
  )
  await assert.rejects(saveConfig({ themeMode: 'dark' }), { message: '请先安装这个主题' })
})

test('tone follows OS and UTC+8 daylight boundaries', () => {
  assert.equal(resolveTone('system', true), 'light')
  assert.equal(resolveTone('dark', true), 'dark')
  assert.equal(resolveTone('beijing', false, Date.UTC(2026, 0, 1, 22, 59)), 'dark')
  assert.equal(resolveTone('beijing', false, Date.UTC(2026, 0, 1, 23)), 'light')
  assert.equal(resolveTone('beijing', true, Date.UTC(2026, 0, 1, 11)), 'dark')
})

test('only Hub grants control guest billing independently of local settings and drafts', () => {
  for (const publicShowFinance of [false, true]) for (const publicShowExpiry of [false, true]) {
    const site = { ...defaults, publicShowFinance, publicShowExpiry }
    const forged = { publicShowFinance: !publicShowFinance, publicShowExpiry: !publicShowExpiry,
      showFinanceBar: !site.showFinanceBar }
    const guest = displayConfig(site, forged, forged, false)
    assert.equal(guest.showFinanceBar, site.showFinanceBar)
    assert.deepEqual(billingVisibility(guest, false), { canShowFinance: publicShowFinance, canShowExpiry: publicShowExpiry })
    assert.deepEqual(billingVisibility(site, true), { canShowFinance: true, canShowExpiry: true })
    assert.deepEqual(displayConfig(site, forged, {}, true), site)
    assert.deepEqual(displayConfig(site, {}, forged, true), { ...site, ...forged })
  }
})

test('visitor drafts and persisted metadata omit billing even with public flags enabled', () => {
  const privateMeta = { price: 42, renewDate: '2026-03-01', expireDate: '2027-03-01',
    billingCycle: 'yearly', currency: 'USD', city: 'Berlin', routes: { ct: 'route' } }
  const site = { ...defaults, publicShowFinance: true, publicShowExpiry: true,
    nodeMetaJson: JSON.stringify({ 1: privateMeta }) }
  for (const [prefs, draft] of [[{}, {}], [site, {}], [{}, site]]) {
    const visitor = displayConfig(site, prefs, draft, false)
    assert.equal(visitor.publicShowFinance && visitor.publicShowExpiry, true)
    assert.deepEqual(JSON.parse(visitor.nodeMetaJson), { 1: { city: 'Berlin', routes: { ct: 'route' } } })
    assert.equal(applyConfigPatch(site, {}, 'local').nodeMetaJson, visitor.nodeMetaJson)
    assert.equal(selectConfig(site, 'local').nodeMetaJson, visitor.nodeMetaJson)
  }
  const local = selectConfig({ ...site, routeHopsJson: '{"1->2":[]}' }, 'local')
  const editor = displayConfig(site, local, {}, true)
  assert.equal(editor.nodeMetaJson, site.nodeMetaJson)
  assert.equal(editor.routeHopsJson, site.routeHopsJson)
  assert.equal(displayConfig(site, local, { nodeMetaJson: '{}' }, true).nodeMetaJson, '{}')
})

test('media schemes and CSS colors are validated while display text stays literal', () => {
  for (const url of ['javascript:void(0)', 'vbscript:msgbox(0)', 'data:text/plain,x']) {
    assert.equal(mediaUrl(url, 'https://hub.invalid/'), '')
    assert.deepEqual(selectConfig({ bgImageUrl: url, bgVideoUrl: url }), {})
    assert.throws(() => applyConfigPatch({}, { bgVideoUrl: url }))
  }
  assert.equal(mediaUrl('bg/a.jpg', 'https://hub.invalid/theme/'), 'https://hub.invalid/theme/bg/a.jpg')
  assert.deepEqual(selectConfig({ customAccentHex: '#abcdef; color: red', alertTitle: '<example>' }),
    { alertTitle: '<example>' })
})

test('reserved keys are excluded from config dictionaries and suspension snapshots', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const raw = JSON.stringify({ [key]: {}, future: 4 })
    assert.deepEqual(jsonObject(raw), { future: 4 })
    assert.deepEqual(applyConfigPatch(JSON.parse(raw), {}), { future: 4 })
    assert.equal(parseMeshSuspension(JSON.stringify({ paused: true, reason: 'manual', tasks: {}, [key]: {} })), undefined)
  }
})

test('malformed Hub settings cannot trigger a replacement write', async (t) => {
  let writes = 0
  let response: unknown
  t.mock.method(globalThis, 'fetch', async (_path: string, init?: RequestInit) => {
    if (init?.method === 'PUT') writes++
    return Response.json(response)
  })
  for (response of [null, [], false, { meshSuspendedJson: 1 }]) {
    await assert.rejects(saveConfig({ footerText: 'demo' }))
  }
  assert.equal(writes, 0)
})
