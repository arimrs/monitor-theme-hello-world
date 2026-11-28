import { useState, type FormEvent } from 'react'
import { calibrateNodeTraffic, updateNodeQuota } from '../lib/admin'
import { bytes } from '../lib/protocol'
import {
  counterKeys,
  toBytes,
  trafficMode,
  trafficModes,
  type Calibration,
  type TrafficPatch,
  type TrafficMode,
  type QuotaPatch,
  type Unit,
} from '../lib/traffic'
import type { Node } from '../lib/types'
import { Chip } from './UI'

export type CalibrationControls = {
  admin: boolean
  onPreview: (id: string, patch: Calibration | null) => void
  onCalibrated?: (id: string, patch: TrafficPatch) => void
  refreshNodes: () => Promise<void>
}
const labels = {
  month_rx: '本月入站',
  month_tx: '本月出站',
  total_rx: '累计入站',
  total_tx: '累计出站',
  traffic_limit: '月流量配额',
}
type Key = keyof typeof labels
export function TrafficCalibration({
  node,
  admin,
  onPreview,
  onCalibrated,
  refreshNodes,
}: CalibrationControls & { node: Node }) {
  const [values, setValues] = useState<Partial<Record<Key, string>>>({})
  const [units, setUnits] = useState<Partial<Record<Key, Unit>>>({})
  const [mode, setMode] = useState<TrafficMode>()
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('')
  const clear = () => {
    setValues({})
    setMode(undefined)
    setDay('')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setMessage('')
    let committed = false
    try {
      const traffic: TrafficPatch = {},
        quota: QuotaPatch = {}
      for (const key of counterKeys)
        if (values[key]?.trim()) traffic[key] = toBytes(values[key]!, units[key] ?? 'GiB')
      if (values.traffic_limit?.trim())
        quota.traffic_limit = toBytes(values.traffic_limit, units.traffic_limit ?? 'GiB')
      if (mode) quota.traffic_mode = mode
      if (day) quota.traffic_reset_day = Number(day)
      if (!Object.keys({ ...traffic, ...quota }).length) throw new Error('请先填写需要修改的字段')
      if (admin) {
        // Apply the reset day before writing counters into the new billing period.
        if (Object.keys(quota).length) {
          await updateNodeQuota(node.id, quota)
          committed = true
          setMode(undefined)
          setDay('')
          setValues((v) => ({ ...v, traffic_limit: '' }))
        }
        if (Object.keys(traffic).length) {
          await calibrateNodeTraffic(node.id, traffic)
          onCalibrated?.(String(node.id), traffic)
        }
        clear()
        await refreshNodes()
      } else {
        onPreview(String(node.id), { ...traffic, ...quota })
        clear()
      }
      setMessage(admin ? '流量校准已保存至 Hub' : '已保存本机模拟校准')
    } catch (e) {
      setMessage((committed ? '配额已保存。' : '') + (e as Error).message)
      if (committed) await refreshNodes().catch(() => {})
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="calibration-form" onSubmit={submit}>
      <header>
        <strong>{node.name}</strong> <Chip tone="cyan">{admin ? 'Hub 管理' : '本机模拟校准'}</Chip>
      </header>
      <fieldset disabled={busy}>
        <div className="settings-grid">
          {(Object.keys(labels) as Key[]).map((key) => (
            <div key={key} className="setting">
              <label htmlFor={'traffic-' + key}>
                {labels[key]} <small>当前 {bytes(node[key])}</small>
              </label>
              <div className="unit-input">
                <input
                  id={'traffic-' + key}
                  className="control"
                  inputMode="decimal"
                  placeholder="保留当前值"
                  value={values[key] ?? ''}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                />
                <select
                  aria-label={labels[key] + '单位'}
                  className="control"
                  value={units[key] ?? 'GiB'}
                  onChange={(e) => setUnits({ ...units, [key]: e.target.value as Unit })}
                >
                  <option>GiB</option>
                  <option>TiB</option>
                </select>
              </div>
            </div>
          ))}
          <label className="setting">
            计费模式
            <select
              className="control"
              value={mode ?? trafficMode(node.traffic_mode)}
              onChange={(e) => setMode(e.target.value as TrafficMode)}
            >
              {Object.entries(trafficModes).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="setting">
            重置日
            <input
              className="control"
              type="number"
              min="1"
              max="31"
              step="1"
              placeholder={String(node.traffic_reset_day || 1)}
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
        </div>
      </fieldset>
      <div className="calibration-actions">
        <button className="primary" disabled={busy}>
          {busy ? '保存中…' : '保存校准'}
        </button>
        {!admin && node.simulatedTraffic && (
          <button
            className="control"
            type="button"
            onClick={() => {
              try {
                onPreview(String(node.id), null)
                clear()
                setMessage('已还原 Hub 读数')
              } catch (e) {
                setMessage((e as Error).message)
              }
            }}
          >
            重置本机模拟
          </button>
        )}
      </div>
      <small role="status">{message}</small>
    </form>
  )
}
