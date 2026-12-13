import manifest from '../../theme.json'
import { fits, record, type Field } from './schema.mjs'
import { api, requestJson, withTimeout } from './http'
import { withHubLock } from './locks'
import { safeKey, validPort } from './protocol'
import type { Config, Scalar } from './types'

export { fits }
export const fields = manifest.config.filter((field) => field.type !== 'title') as Field[]
export const storageKey = 'hello-world:prefs'
const siteCacheKey = 'hello-world:last-site'
const url = `/api/themes/${manifest.short}/config`
export const defaults = Object.fromEntries(fields.map((field) => [field.key, field.default])) as Config

function readLocal(key: string) {
  try {
    return record(JSON.parse(localStorage.getItem(key) ?? '{}'))
  } catch {
    return {}
  }
}

export function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export const billingControls = ['showFinanceBar', 'publicShowFinance', 'publicShowExpiry'] as const
const adminOnlyControls = [...billingControls, 'meshSuspendedJson'] as const
const localField = (key: string) => !adminOnlyControls.some((setting) => setting === key)
export function mediaUrl(value: string, base = location.href) {
  if (!value.trim()) return ''
  try {
    const url = new URL(value, base)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch {
    return ''
  }
}

const fitsConfig = (field: Field, value: unknown) =>
  fits(field, value) &&
  (field.key !== 'meshProbePort' || validPort(value)) &&
  (field.key !== 'customAccentHex' || value === '' || /^#[0-9a-f]{6}$/i.test(String(value))) &&
  (!['bgImageUrl', 'bgVideoUrl'].includes(field.key) || value === '' || !!mediaUrl(String(value), 'https://hub.invalid/'))

export function selectConfig(raw: unknown, source: 'site' | 'local' = 'site'): Partial<Config> {
  const saved = record(raw)
  return Object.fromEntries(
    fields
      .filter((field) => (source === 'site' || localField(field.key)) && fitsConfig(field, saved[field.key]))
      .map((field) => [field.key, source === 'local' && field.key === 'nodeMetaJson'
        ? publicNodeMeta(String(saved[field.key])) : saved[field.key]]),
  )
}

export function localPrefs() {
  return selectConfig(readLocal(storageKey), 'local')
}

export function initialConfig(): Config {
  return { ...defaults, ...selectConfig(readLocal(siteCacheKey), 'local'), ...localPrefs() }
}

export function cacheSiteMode(site: Pick<Config, 'themeMode'>) {
  writeLocal(siteCacheKey, { themeMode: site.themeMode })
}

export async function loadConfig(signal?: AbortSignal): Promise<{ site: Config; config: Config }> {
  let saved: unknown = {}
  try {
    saved = await withTimeout(15_000, (request) => api<unknown>(url, { signal: request }), signal)
  } catch {
    /* Site configuration is optional at startup. */
  }
  const site = { ...defaults, ...selectConfig(saved) }
  return { site, config: { ...site, ...localPrefs() } }
}

export function applyConfigPatch(raw: unknown, values: Partial<Config>, source: 'site' | 'local' = 'site') {
  const next = { ...record(raw) }
  for (const key of Object.keys(next)) if (!safeKey(key)) delete next[key]
  if (source === 'local') for (const key of adminOnlyControls) delete next[key]
  const patch = values as Record<string, Scalar>
  for (const field of fields) {
    if (source === 'local' && !localField(field.key)) continue
    if (!Object.hasOwn(patch, field.key)) continue
    const value = patch[field.key]
    if (!fitsConfig(field, value)) throw new Error(`${field.label}的设置值无效`)
    if (value === field.default) delete next[field.key]
    else next[field.key] = value
  }
  if (source === 'local' && typeof next.nodeMetaJson === 'string') next.nodeMetaJson = publicNodeMeta(next.nodeMetaJson)
  return next
}

export async function saveConfig(patch: Partial<Config> | ((site: Config) => Partial<Config>)) {
  const save = async () => {
    const raw = await readHubSettings()
    const values = typeof patch === 'function' ? patch({ ...defaults, ...selectConfig(raw) }) : patch
    if (!Object.keys(values).length) return values
    const request = requestJson('PUT', applyConfigPatch(raw, values))
    if (new TextEncoder().encode(String(request.body)).byteLength > 64 * 1024) throw new Error('主题设置超过 64 KiB')
    await api(url, request)
    return values
  }
  return withHubLock('hello-world:config-save', save)
}

export function saveLocal(values: Partial<Config>) {
  if (!writeLocal(storageKey, selectConfig(values, 'local'))) throw new Error('浏览器未能保存本机设置')
}

export function jsonObject(value: string) {
  try {
    return Object.fromEntries(Object.entries(record(JSON.parse(value))).filter(([key]) => safeKey(key)))
  } catch {
    return {}
  }
}

function publicNodeMeta(value: string) {
  return JSON.stringify(Object.fromEntries(Object.entries(jsonObject(value)).map(([id, raw]) => {
    const data = record(raw)
    const fields = Object.fromEntries(Object.entries(data).filter(([key, item]) =>
      (['city', 'geoSource', 'asn', 'asnOrg'].includes(key) && typeof item === 'string') ||
      (['lat', 'lng', 'meshPort'].includes(key) && Number.isFinite(item))))
    const routes = Object.entries(record(data.routes)).filter(([key, item]) =>
      ['ct', 'cm', 'cu'].includes(key) && typeof item === 'string')
    return [id, { ...fields, ...(routes.length && { routes: Object.fromEntries(routes) }) }]
  })))
}

export function billingVisibility(site: Config, admin: boolean) {
  return {
    canShowFinance: Boolean(admin || site.publicShowFinance),
    canShowExpiry: Boolean(admin || site.publicShowExpiry),
  }
}

export function displayConfig(site: Config, prefs: Partial<Config>, draft: Partial<Config>, admin: boolean): Config {
  const config = { ...site, ...prefs, ...(!admin && draft) }
  for (const key of billingControls) config[key] = site[key]
  config.meshSuspendedJson = site.meshSuspendedJson
  // Admin editors save entire maps. Start from Hub copies, including unedited entries.
  if (admin) return { ...config, nodeMetaJson: site.nodeMetaJson, routeHopsJson: site.routeHopsJson, ...draft }
  return { ...config, nodeMetaJson: publicNodeMeta(config.nodeMetaJson) }
}

export type MeshSuspension = {
  paused: boolean
  reason: 'theme-switch' | 'manual'
  autoJoin?: number[]
  tasks: Record<string, number[]>
}

export const positiveId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0

export function parseMeshSuspension(value: string): MeshSuspension | undefined {
  try {
    const state = record(JSON.parse(value))
    const { paused, reason, tasks } = state
    if (Object.keys(state).some((key) => !safeKey(key)) || typeof paused !== 'boolean' ||
      (reason !== 'theme-switch' && reason !== 'manual') || tasks !== record(tasks)) return
    const entries = Object.entries(tasks)
    if (entries.some(([id, ids]) => !/^[1-9]\d*$/.test(id) || !positiveId(Number(id)) ||
      !Array.isArray(ids) || !ids.every(positiveId))) return
    const autoJoin = state.autoJoin
    if (autoJoin !== undefined && (!Array.isArray(autoJoin) ||
      !autoJoin.every((id) => positiveId(id) && Object.hasOwn(tasks, id)))) return
    return {
      paused, reason,
      ...(Array.isArray(autoJoin) && autoJoin.length > 0 && { autoJoin: [...new Set<number>(autoJoin)] }),
      tasks: Object.fromEntries(entries.map(([id, ids]) => [id, [...new Set(ids as number[])]])),
    }
  } catch {
    return undefined
  }
}

async function readHubSettings() {
  const raw = await api<unknown>(url)
  const saved = record(raw)
  if (saved !== raw) throw new Error('Hub 返回的主题设置无效')
  if (Object.hasOwn(saved, 'meshSuspendedJson') && typeof saved.meshSuspendedJson !== 'string')
    throw new Error('Hub 的互测托管状态无效，请检查主题设置')
  return saved
}

export async function getSiteConfig() {
  return { ...defaults, ...selectConfig(await readHubSettings()) }
}

export function resolveTone(mode: Config['themeMode'], prefersLight: boolean, now = Date.now()) {
  if (mode === 'system') return prefersLight ? 'light' : 'dark'
  if (mode === 'beijing') {
    const hour = new Date(now + 28_800_000).getUTCHours()
    return hour >= 7 && hour < 19 ? 'light' : 'dark'
  }
  return mode
}
