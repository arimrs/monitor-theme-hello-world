import { parseTrafficLedger } from '../lib/trafficLedger'
import { bytes } from '../lib/protocol'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  Check,
  Database,
  Globe2,
  Palette,
  RotateCcw,
  Save,
  Satellite,
  SlidersHorizontal,
  WalletCards,
} from 'lucide-react'
import {
  adminNodes, discoverNodes, getInstalledThemes, getTasks, meshPlan, resumeMeshTasks, suspendMeshTasks, switchHubTheme,
  syncNodeFinance, ThemeSwitchError, type HubTheme,
} from '../lib/admin'
import { accentColors } from '../lib/accents'
import { billingControls, fields, jsonObject, parseMeshSuspension } from '../lib/config'
import { formatGeoLocation } from '../lib/geo'
import { cycleLabels, currency } from '../lib/finance'
import { readMeta } from '../lib/geo'
import { finite, flag, validPort } from '../lib/protocol'
import type { Carrier, Config, Node, NodeMeta } from '../lib/types'
import { asnFor } from '../lib/mesh'
import { imagePresets, mediaUrl } from './AmbientBackdrop'
import { Chip, Drawer, Glass } from './UI'

const appearance = fields
  .slice(
    0,
    fields.findIndex((field) => field.key === 'showGlobe'),
  )
  .map((field) => field.key as keyof Config)
const topology = [
  'showGlobe',
  'globeMode',
  'globeAutoRotate',
  'showMeshArcs',
  'showAsnLabels',
  'meshRefreshSec',
  'meshProbePort',
  'showMeshMatrix',
  'meshProbeMappingJson',
  'routeHopsJson',
  'cityRulesText',
] as const
const finance = ['baseCurrency', 'exchangeRatesJson', 'showBackhaulSection'] as const
const site = ['cardLatencyRulesText', 'alertEnabled', 'alertTitle', 'alertContent', 'footerText'] as const
const settingExamples = {
  cardLatencyRulesText: '电信=上海电信\n联通=北京联通\n移动=广东移动\n香港=HKG\n德国=19',
}
const studioTabs = [
  { title: '外观与背景', icon: Palette },
  { title: '地球与互联', icon: Globe2 },
  { title: '流量与续费校准', icon: WalletCards },
  { title: '保存设置', icon: Save },
]

type Props = {
  config: Config
  nodes: Node[]
  admin: boolean
  close: () => void
  patch: (patch: Partial<Config>) => void
  save: () => Promise<void>
  reset: () => void
  onCalibrate: (id: string) => void
  refreshMesh: () => void
  acceptSitePatch: (patch: Partial<Config>, keepPaused?: boolean) => void
  meshMapping: string
}

function Settings({ keys, config, patch }: Pick<Props, 'config' | 'patch'> & { keys: readonly (keyof Config)[] }) {
  return (
    <div className="settings-grid">
      {keys.map((key) => {
        const field = fields.find((item) => item.key === key)
        if (!field) return null
        if (
          (key === 'bgImageUrl' && config.bgType !== 'image') ||
          (key === 'bgVideoUrl' && config.bgType !== 'video') ||
          (key === 'auroraPreset' && config.bgType !== 'aurora')
        )
          return null
        const value = config[key]
        const set = (value: string | number | boolean) => patch({ [key]: value })
        if (key === 'accentPreset')
          return (
            <div className="setting field-wide" key={key}>
              <span className="input-label">{field.label}</span>
              <div className="swatch-row">
                {field.options?.map((option) => (
                  <button
                    key={option.value}
                    className="swatch"
                    title={option.label}
                    aria-label={option.label}
                    aria-pressed={value === option.value && !config.customAccentHex}
                    style={{ background: accentColors[option.value] }}
                    onClick={() => patch({ accentPreset: option.value, customAccentHex: '' })}
                  >
                    {value === option.value && !config.customAccentHex && <Check size={15} />}
                  </button>
                ))}
              </div>
              <small>{field.help}</small>
            </div>
          )
        return (
          <label
            key={key}
            className={`setting ${field.type === 'text' || ['bgImageUrl', 'bgVideoUrl'].includes(key) ? 'field-wide' : ''}`}
          >
            <span className="input-label">
              {field.label}
              {field.type === 'number' && key !== 'meshProbePort' && <b>{String(value)}</b>}
              {field.type === 'boolean' && (
                <input
                  type="checkbox"
                  className="switch"
                  checked={Boolean(value)}
                  onChange={(event) => set(event.target.checked)}
                />
              )}
            </span>
            {field.type === 'select' && (
              <select className="control" value={String(value)} onChange={(event) => set(event.target.value)}>
                {field.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
            {field.type === 'number' && (
              <input
                className={key === 'meshProbePort' ? 'control' : undefined}
                type={key === 'meshProbePort' ? 'number' : 'range'}
                min={field.min}
                max={field.max}
                step={1}
                value={key === 'meshProbePort' && !value ? '' : Number(value)}
                onChange={(event) => set(Number(event.target.value))}
              />
            )}
            {field.type === 'string' && (
              <input
                className="control"
                value={String(value)}
                placeholder={key === 'customAccentHex' ? '#A892FF' : undefined}
                onChange={(event) => set(event.target.value)}
              />
            )}
            {field.type === 'text' && (
              <textarea
                className="control"
                rows={key === 'routeHopsJson' ? 6 : key === 'cardLatencyRulesText' ? 5 : 3}
                value={String(value)}
                spellCheck={false}
                onChange={(event) => set(event.target.value)}
              />
            )}
            <small>{field.help}</small>
            {key === 'cardLatencyRulesText' && (
              <code className="setting-example">{settingExamples[key]}</code>
            )}
          </label>
        )
      })}
    </div>
  )
}

function ImageGallery({ config, patch }: Pick<Props, 'config' | 'patch'>) {
  if (config.bgType !== 'image') return null
  return (
    <div className="image-gallery" aria-label="内置图像预设">
      {imagePresets.map((item) => (
        <button
          key={item.url}
          aria-pressed={config.bgImageUrl === item.url}
          onClick={() => patch({ bgImageUrl: item.url })}
        >
          <img alt="" src={item.url} />
          <span>{item.name}</span>
        </button>
      ))}
      {config.bgImageUrl &&
        !imagePresets.some((item) => item.url === config.bgImageUrl) &&
        mediaUrl(config.bgImageUrl) && (
          <figure>
            <img src={mediaUrl(config.bgImageUrl)} alt="自定义背景预览" referrerPolicy="no-referrer" />
            <figcaption>图像预览</figcaption>
          </figure>
        )}
    </div>
  )
}

function MetadataTable({
  nodes,
  config,
  patch,
  admin,
  execute,
  onCalibrate,
}: Pick<Props, 'onCalibrate' | 'nodes' | 'config' | 'patch' | 'admin'> & {
  execute: (job: () => Promise<string>) => void
}) {
  const book = parseTrafficLedger(config.trafficLedgerJson)
  const archived = Object.values(book.nodes).filter((e) => e.retired)
  const [unit, setUnit] = useState('GiB')
  const factor = unit === 'GiB' ? 2 ** 30 : 2 ** 40
  const meta = useMemo(() => readMeta(config.nodeMetaJson), [config.nodeMetaJson])
  const [selected, setSelected] = useState('')
  const [clearExpiry, setClearExpiry] = useState(false)
  const node = nodes.find((item) => String(item.id) === selected) ?? nodes[0]
  const id = node ? String(node.id) : ''
  const value = Object.hasOwn(meta, id) ? meta[id] : {}
  const update = (changes: NodeMeta) =>
    patch({ nodeMetaJson: JSON.stringify({ ...meta, [id]: { ...value, ...changes } }, null, 2) })
  const editNumber = (input: string) => (input === '' ? undefined : Number(input))
  const setText = (
    key: 'city' | 'asn' | 'asnOrg' | 'renewDate' | 'expireDate' | 'currency' | 'billingCycle',
    text: string,
  ) => update(key === 'city' ? { city: text, geoSource: 'manual' } : { [key]: text })
  return (
    <>
      <h3 className="studio-subheading">{admin ? '节点续费与元数据管理' : '节点元数据'}</h3>
      {nodes.length > 0 ? (
        <div className="table-overflow studio-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>节点</th>
                <th>自治号 / 机房</th>
                {admin && <th>价格 / 到期</th>}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {nodes.map((item) => {
                const override = meta[String(item.id)]
                const peer = asnFor(item, override)
                const amount = override?.price ?? item.price
                return (
                  <tr key={item.id} data-selected={String(item.id) === id}>
                    <th scope="row">
                      {flag(item.country)} {item.name}
                    </th>
                    <td>
                      {peer.asn || '—'}
                      {peer.inferred && ' ≈'}
                      <small className="table-secondary">{formatGeoLocation(override?.city, item.country) || peer.org}</small>
                    </td>
                    {admin && <td>
                      {finite(amount) ? currency(amount, override?.currency || item.currency || 'CNY') : '—'}
                      <small className="table-secondary">{override?.expireDate || item.expires_at || '—'}</small>
                    </td>}
                    <td>
                      <button
                        className="control"
                        aria-pressed={String(item.id) === id}
                        onClick={() => {
                          setSelected(String(item.id))
                          setClearExpiry(false)
                        }}
                      >
                        编辑
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">当前没有可编辑的节点。</p>
      )}
      {node && (
        <Glass className="metadata-editor" key={id}>
          <h4>
            {flag(node.country)} {node.name}
          </h4>
          <button className="control" onClick={() => onCalibrate(id)}>
            流量校准
          </button>
          <div className="settings-grid">
            {admin && <>
            <label className="setting">
              <span className="input-label">续费日期</span>
              <input
                className="control"
                type="date"
                value={value.renewDate ?? ''}
                onChange={(e) => setText('renewDate', e.target.value)}
              />
            </label>
            <label className="setting">
              <span className="input-label">到期日期</span>
              <input
                className="control"
                type="date"
                value={value.expireDate ?? ''}
                onChange={(e) => {
                  setText('expireDate', e.target.value)
                  if (e.target.value) setClearExpiry(false)
                }}
              />
              <small>Hub 到期日期 {node.expires_at || '—'}</small>
            </label>
            <label className="setting">
              <span className="input-label">价格</span>
              <input
                className="control"
                type="number"
                min="0"
                step="0.01"
                value={value.price ?? ''}
                placeholder={String(node.price ?? '')}
                onChange={(e) => update({ price: editNumber(e.target.value) })}
              />
            </label>
            <label className="setting">
              <span className="input-label">币种</span>
              <input
                className="control"
                value={value.currency ?? ''}
                maxLength={3}
                placeholder={node.currency || 'CNY'}
                onChange={(e) => setText('currency', e.target.value.toUpperCase())}
              />
            </label>
            <label className="setting">
              <span className="input-label">付款周期</span>
              <input
                className="control"
                list="cycle-options"
                value={value.billingCycle ?? ''}
                placeholder={node.billing_cycle || 'monthly'}
                onChange={(e) => setText('billingCycle', e.target.value)}
              />
              <datalist id="cycle-options">
                {Object.entries(cycleLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
                <option value="60m">60 个月</option>
              </datalist>
              <small>支持 1m–1200m 及命名周期。</small>
            </label>
            </>}
            <label className="setting">
              <span className="input-label">ASN 自治号</span>
              <input
                className="control"
                value={value.asn ?? ''}
                placeholder={asnFor(node).asn || 'AS12345'}
                onChange={(e) => setText('asn', e.target.value)}
              />
            </label>
            <label className="setting">
              <span className="input-label">运营商 / 机房</span>
              <input
                className="control"
                value={value.asnOrg ?? ''}
                onChange={(e) => setText('asnOrg', e.target.value)}
              />
            </label>
            {admin && (
              <label className="setting">
                <span className="input-label">互测端口</span>
                <input
                  className="control"
                  type="number"
                  min={1}
                  max={65535}
                  step={1}
                  value={value.meshPort ?? ''}
                  placeholder={String(config.meshProbePort)}
                  onChange={(event) => {
                    const port = editNumber(event.target.value)
                    if (port === undefined || validPort(port)) update({ meshPort: port })
                  }}
                />
                <small>留空时使用默认互测端口。</small>
              </label>
            )}
            <label className="setting">
              <span className="input-label">城市</span>
              <input
                className="control"
                value={value.city ?? ''}
                onChange={(e) => setText('city', e.target.value)}
              />
            </label>
            <label className="setting">
              <span className="input-label">纬度</span>
              <input
                className="control"
                type="number"
                min="-90"
                max="90"
                step="any"
                value={value.lat ?? ''}
                onChange={(e) => update({ lat: editNumber(e.target.value), geoSource: 'manual' })}
              />
            </label>
            <label className="setting">
              <span className="input-label">经度</span>
              <input
                className="control"
                type="number"
                min="-180"
                max="180"
                step="any"
                value={value.lng ?? ''}
                onChange={(e) => update({ lng: editNumber(e.target.value), geoSource: 'manual' })}
              />
            </label>
            {(
              [
                ['ct', '电信', 'CN2 GIA'],
                ['cu', '联通', '9929'],
                ['cm', '移动', 'CMIN2'],
              ] as [Carrier, string, string][]
            ).map(([key, label, placeholder]) => (
              <label key={key} className="setting">
                <span className="input-label">{label}回程标签</span>
                <input
                  className="control"
                  value={value.routes?.[key] ?? ''}
                  placeholder={placeholder}
                  onChange={(e) => update({ routes: { ...value.routes, [key]: e.target.value } })}
                />
              </label>
            ))}
          </div>
          {admin && (
            <div className="metadata-sync">
              {!value.expireDate && (
                <label>
                  <input
                    type="checkbox"
                    checked={clearExpiry}
                    onChange={(event) => setClearExpiry(event.target.checked)}
                  />{' '}
                  清除 Hub 到期日期
                </label>
              )}
              <button
                className="control"
                onClick={() =>
                  execute(async () => {
                    await syncNodeFinance(node, value, clearExpiry)
                    return `已同步 ${node.name} 的账单字段`
                  })
                }
              >
                <Database size={15} /> 同步价格/到期至 Hub
              </button>
            </div>
          )}
        </Glass>
      )}
      {admin && <details className="studio-json">
        <summary>高级编辑 · 节点元数据 JSON</summary>
        <Settings keys={['nodeMetaJson']} config={config} patch={patch} />
      </details>}
      <h3 className="studio-subheading">流量累计账本</h3>
      <p>
        已归档 {archived.length} 台 · {bytes(archived.reduce((sum, e) => sum + e.totalRx + e.totalTx, 0))}
      </p>
      <div className="settings-grid">
        <label>
          历史基准单位{' '}
          <select className="control" value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option>GiB</option>
            <option>TiB</option>
          </select>
        </label>
        {(['baselineRx', 'baselineTx'] as const).map((key) => (
          <label key={key}>
            {key === 'baselineRx' ? '入站' : '出站'}历史基准{' '}
            <input
              className="control"
              type="number"
              min="0"
              step="any"
              value={book[key] === undefined ? '' : book[key]! / factor}
              onChange={(e) =>
                patch({
                  trafficLedgerJson: JSON.stringify({
                    ...book,
                    [key]:
                      e.target.value === '' ? undefined : Math.max(0, Math.round(Number(e.target.value) * factor)),
                  }),
                })
              }
            />
          </label>
        ))}
        <button
          className="control"
          disabled={!archived.length}
          onClick={() =>
            patch({
              trafficLedgerJson: JSON.stringify({
                ...book,
                nodes: Object.fromEntries(Object.entries(book.nodes).filter(([, e]) => !e.retired)),
              }),
            })
          }
        >
          清空已删节点归档
        </button>
      </div>
      <Settings keys={admin ? [...billingControls, ...finance] : finance} config={config} patch={patch} />
    </>
  )
}

function AdminTools({
  config,
  patch,
  refreshMesh,
  acceptSitePatch,
  meshMapping,
  execute,
  busy,
}: Pick<Props, 'config' | 'patch' | 'refreshMesh' | 'acceptSitePatch' | 'meshMapping'> & {
  execute: (job: () => Promise<string>) => void
  busy: boolean
}) {
  const [customPort, setPort] = useState<string>()
  const port = customPort ?? String(config.meshProbePort)
  const meta = useMemo(() => readMeta(config.nodeMetaJson), [config.nodeMetaJson])
  const mapping = useMemo(() => jsonObject(meshMapping), [meshMapping])
  const suspension = parseMeshSuspension(config.meshSuspendedJson)
  const paused = suspension?.paused === true
  const [themes, setThemes] = useState<HubTheme[]>()
  const [themeError, setThemeError] = useState('')
  const [pauseIncomplete, setPauseIncomplete] = useState(false)
  const [target, setTarget] = useState('')
  const [preview, setPreview] = useState<ReturnType<typeof meshPlan>>()
  useEffect(() => {
    const controller = new AbortController()
    void getInstalledThemes(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setThemes(rows.filter((row) => row.short !== 'hello-world'))
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setThemeError((error as Error).message)
    })
    return () => controller.abort()
  }, [])
  const pauseOrResume = () => execute(async () => {
    const fleet = await adminNodes()
    if (paused && !pauseIncomplete) {
      const result = await resumeMeshTasks(fleet, config.meshProbePort, meta, mapping, config.meshSuspendedJson)
      if (result.configPatch) acceptSitePatch(result.configPatch)
      refreshMesh()
      if (result.failures.length) throw new Error(`互测恢复未完成：${result.failures.join('；')}`)
      return `互测已恢复 · 应用 ${result.applied} 项，跳过 ${result.skipped} 项`
    }
    const result = await suspendMeshTasks(fleet, mapping, 'manual')
    setPauseIncomplete(result.failures.length > 0)
    acceptSitePatch(result.configPatch)
    setPreview(undefined)
    refreshMesh()
    if (result.failures.length) throw new Error(`部分互测暂停失败：${result.failures.join('；')}`)
    return `已暂停 ${result.suspendedTasks} 个互测任务`
  })
  const switchTheme = () => execute(async () => {
    try {
      await switchHubTheme(target, await adminNodes(), mapping)
      location.assign('/')
      return '正在切换 Hub 主题…'
    } catch (error) {
      if (error instanceof ThemeSwitchError) acceptSitePatch(error.configPatch, true)
      throw error
    }
  })
  const handlePreview = (event: FormEvent) => {
    event.preventDefault()
    execute(async () => {
      const next = meshPlan(await adminNodes(), await getTasks(), Number(port), meta, { mapping })
      setPreview(next)
      return `预览已生成 · ${next.planned.length} 个目标`
    })
  }
  const apply = (syncPorts = false) => execute(async () => {
    const result = await resumeMeshTasks(await adminNodes(), Number(port), meta, mapping, config.meshSuspendedJson, { syncPorts, provisionOnly: true })
    if (result.configPatch) acceptSitePatch(result.configPatch)
    setPreview(undefined)
    refreshMesh()
    const summary = `已新建 ${result.created} 条，应用 ${result.applied} 项，跳过 ${result.skipped} 项。`
    if (result.failures.length) throw new Error(`${summary}部分失败：${result.failures.join('；')}`)
    return summary
  })
  return (
    <div className="admin-tools">
      <Glass className="admin-tool mesh-hosting">
        <h3><Globe2 size={17} /> 主题切换与互测托管</h3>
        <Chip tone={paused ? 'amber' : 'green'}>
          {pauseIncomplete ? '暂停未完成' : paused ? suspension.reason === 'manual' ? '已手动暂停' : '已暂停（切换主题托管）' : '运行中'}
        </Chip>
        <p>通过此处切换主题会移除本主题创建的 [MESH] 互测任务（其他自定义映射探针仅暂停分配），切换后其他主题不再显示 [MESH] 列表。切回 Hello World 后，管理员打开页面即自动重建并恢复互测；若从 Hub 后台切换，请先在此点击暂停。</p>
        <div className="mesh-port">
          <select className="control theme-picker" aria-label="目标 Hub 主题" value={target}
            onChange={(event) => setTarget(event.target.value)} disabled={busy || !themes?.length}>
            <option value="">{themeError ? '无法读取主题' : !themes ? '正在读取主题…' : themes.length ? '选择其他 Hub 主题' : '未安装其他主题'}</option>
            {themes?.map((theme) => <option key={theme.short} value={theme.short}>{theme.name}</option>)}
          </select>
          <button className="primary" disabled={busy || !target} onClick={switchTheme}>取消本主题互测并切换主题</button>
          <button className="control" disabled={busy} onClick={pauseOrResume}>
            {paused && !pauseIncomplete ? '立即恢复本主题互测' : '暂停本主题全部互测'}
          </button>
        </div>
        {themeError && <p role="status">{themeError}</p>}
      </Glass>
      <Glass className="admin-tool">
        <h3>
          <Satellite size={17} /> VPS 互测任务
        </h3>
        <p>节点通过 TCP 互测。如果探针超时，请检查防火墙和监听端口，试用已开放的 22 或 80，或在节点元数据中设置互测端口。</p>
        <form className="mesh-port" onSubmit={handlePreview}>
          <label>
            TCP 端口{' '}
            <input
              className="control"
              type="number"
              min="1"
              max="65535"
              step="1"
              required
              value={port}
              onChange={(event) => {
                setPort(event.target.value)
                setPreview(undefined)
              }}
            />
          </label>
          <button className="control" disabled={busy}>
            预览任务 <ArrowRight size={15} />
          </button>
        </form>
        <div className="mesh-port">
          <button className="primary" disabled={busy || paused || !validPort(Number(port))} onClick={() => apply()}>
            补齐缺失互测
          </button>
          <button className="control" disabled={busy || paused || !validPort(Number(port))} onClick={() => apply(true)}>
            校准互测目标端口/IP
          </button>
        </div>
        {preview && (
          <div className="task-preview">
            {!preview.planned.length && <p>当前没有待部署的任务。</p>}
            {preview.planned.map((item) => (
              <div key={item.task?.id ?? item.name}>
                <strong>{item.name}</strong>
                <small>
                  {item.target} · {item.needsUpdate ? '更新' : item.task ? '复用' : '新建'} · 分配 {item.consumerIds.length} 台
                </small>
              </div>
            ))}
            {preview.skipped.length > 0 && (
              <details>
                <summary>跳过 {preview.skipped.length} 项</summary>
                <ul>
                  {preview.skipped.map((entry, index) => (
                    <li key={index}>{entry}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </Glass>
      <Glass className="admin-tool">
        <h3>
          <Globe2 size={17} /> ASN 与地理信息
        </h3>
        <p>识别时将节点的公网 IP 提交给 ipwho.is，必要时改用 ipapi.co 或 ip.sb。识别结果保存在主题草稿中。</p>
        <button
          className="control"
          disabled={busy}
          onClick={() =>
            execute(async () => {
              const result = await discoverNodes(await adminNodes())
              const next = readMeta(config.nodeMetaJson)
              for (const [id, { city, lat, lng, geoSource, ...network }] of Object.entries(result.meta)) {
                const current = next[id]
                next[id] = current?.geoSource === 'manual'
                  ? { ...current, ...network }
                  : { ...current, ...network, ...(geoSource && {
                    city: city ?? current?.city, lat: lat ?? current?.lat, lng: lng ?? current?.lng, geoSource,
                  }) }
              }
              if (Object.keys(result.meta).length) patch({ nodeMetaJson: JSON.stringify(next, null, 2) })
              return `已识别 ${Object.keys(result.meta).length} 台${result.missed.length ? `，未识别：${result.missed.join('、')}` : ''}。可在保存设置中提交。`
            })
          }
        >
          重新识别 ASN
        </button>
      </Glass>
    </div>
  )
}

export function ThemeStudioModal({
  config,
  nodes,
  admin,
  close,
  patch,
  save,
  reset,
  refreshMesh,
  acceptSitePatch,
  meshMapping,
  onCalibrate,
}: Props) {
  const [tab, setTab] = useState(0)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [feedback, setFeedback] = useState<{ message: string; ok: boolean }>()
  const execute = (job: () => Promise<string>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setFeedback(undefined)
    void Promise.resolve().then(job)
      .then((message) => setFeedback({ message, ok: true }))
      .catch((error: unknown) => setFeedback({ message: (error as Error).message, ok: false }))
      .finally(() => {
        running.current = false
        setBusy(false)
      })
  }
  return (
    <Drawer title="主题工坊" description="HELLO WORLD STUDIO" close={close} className="studio-drawer">
      <div className="studio-tabs scroll-x" aria-label="主题工坊页面">
        {studioTabs.map(({ title, icon: Icon }, index) => (
          <button
            key={title}
            aria-pressed={tab === index}
            onClick={() => {
              setTab(index)
              setFeedback(undefined)
            }}
          >
            <Icon size={16} />
            {title}
          </button>
        ))}
      </div>
      <div className="drawer-content studio-body">
        {tab === 0 && (
          <>
            <Settings keys={appearance} config={config} patch={patch} />
            <ImageGallery config={config} patch={patch} />
          </>
        )}
        {tab === 1 && (
          <>
            <Settings keys={topology} config={config} patch={patch} />
            {admin && (
              <AdminTools config={config} patch={patch} refreshMesh={refreshMesh} acceptSitePatch={acceptSitePatch}
                meshMapping={meshMapping} execute={execute} busy={busy} />
            )}
          </>
        )}
        {tab === 2 && (
          <MetadataTable
            onCalibrate={onCalibrate}
            nodes={nodes}
            config={config}
            patch={patch}
            admin={admin}
            execute={execute}
          />
        )}
        {tab === 3 && (
          <>
            <div className="studio-save-status">
              <SlidersHorizontal size={21} />
              <div>
                <strong>{admin ? '站点设置' : '本机偏好'}</strong>
                <p>
                  {admin
                    ? '站点保存生效后，访客仍可使用自己的显示偏好。'
                    : (
                        <>
                          偏好保存在当前浏览器。
                          <a href="/admin/" style={{ color: 'var(--accent)', marginLeft: 4 }}>
                            登录管理员账号 ↗
                          </a>{' '}
                          后可以保存站点设置。
                        </>
                      )}
                </p>
              </div>
              <Chip tone="violet">{admin ? 'Hub' : '本机'}</Chip>
            </div>
            <Settings keys={site} config={config} patch={patch} />
            <button
              className="control"
              disabled={busy}
              onClick={() => {
                reset()
                setFeedback({ message: '已预览默认设置，可点击保存提交。', ok: true })
              }}
            >
              <RotateCcw size={15} /> 恢复默认
            </button>
          </>
        )}
      </div>
      <footer className="studio-footer">
        {feedback && (
          <p role="status" className={feedback.ok ? 'success-notice' : 'error-notice'}>
            {feedback.message}
          </p>
        )}
        <div className="studio-footer-actions">
          <small>{busy ? '正在处理…' : '修改会即时预览'}</small>
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              execute(async () => {
                await save()
                return admin ? '已保存到站点配置' : '已保存本机预览偏好'
              })
            }
          >
            <Save size={16} /> {admin ? '保存到站点配置 (Hub)' : '保存为本机预览偏好'}
          </button>
        </div>
      </footer>
    </Drawer>
  )
}
