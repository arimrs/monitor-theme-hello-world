import manifest from '../../theme.json'
import { fits, record, type Field } from './schema.mjs'
import { api, requestJson, withTimeout } from './http'
import { withHubLock } from './locks'
import { validPort } from './protocol'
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
const fitsConfig = (field: Field, value: unknown) =>
  fits(field, value) && (field.key !== 'meshProbePort' || validPort(value))

export function selectConfig(raw: unknown, source: 'site' | 'local' = 'site'): Partial<Config> {
  const saved = record(raw)
  return Object.fromEntries(
    fields
      .filter((field) => (source === 'site' || localField(field.key)) && fitsConfig(field, saved[field.key]))
      .map((field) => [field.key, saved[field.key]]),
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
  delete next.__proto__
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
  return next
}

export async function saveConfig(patch: Partial<Config> | ((site: Config) => Partial<Config>)) {
  const save = async () => {
    const raw = await api<unknown>(url)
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
    return Object.fromEntries(Object.entries(record(JSON.parse(value))).filter(([key]) => key !== '__proto__'))
  } catch {
    return {}
  }
}

export type MeshSuspension = {
  paused: boolean
  reason: 'theme-switch' | 'manual'
  tasks: Record<string, number[]>
}

export const positiveId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0

export function parseMeshSuspension(value: string): MeshSuspension | undefined {
  try {
    const state = record(JSON.parse(value))
    const { paused, reason, tasks } = state
    if (Object.hasOwn(state, '__proto__') || typeof paused !== 'boolean' ||
      (reason !== 'theme-switch' && reason !== 'manual') || tasks !== record(tasks)) return
    const entries = Object.entries(tasks)
    if (entries.some(([id, ids]) => !/^[1-9]\d*$/.test(id) || !positiveId(Number(id)) ||
      !Array.isArray(ids) || !ids.every(positiveId))) return
    return { paused, reason, tasks: Object.fromEntries(entries.map(([id, ids]) => [id, [...new Set(ids as number[])]])) }
  } catch {
    return undefined
  }
}

export async function getSiteConfig() {
  const saved = record(await api<unknown>(url))
  if (Object.hasOwn(saved, 'meshSuspendedJson') && typeof saved.meshSuspendedJson !== 'string')
    throw new Error('Hub 的互测托管状态无效，请检查主题设置')
  return { ...defaults, ...selectConfig(saved) }
}

export function resolveTone(mode: Config['themeMode'], prefersLight: boolean, now = Date.now()) {
  if (mode === 'system') return prefersLight ? 'light' : 'dark'
  if (mode === 'beijing') {
    const hour = new Date(now + 28_800_000).getUTCHours()
    return hour >= 7 && hour < 19 ? 'light' : 'dark'
  }
  return mode
}
