import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { EChartsCoreOption } from 'echarts/core'
import { fetchHistory, useVisible } from '../lib/api'
import { categoryFor } from '../lib/backhaul'
import { jsonObject } from '../lib/config'
import { jitterText, latencyText, lossText } from '../lib/mesh'
import { bytes, finite, historyLabel, historyWindows, pingSeries } from '../lib/protocol'
import type { History, Id, Metrics, Node, Ping } from '../lib/types'
import { Glass } from './UI'

const Chart = lazy(() => import('./Chart'))
const palette = [
  '#aa89fa',
  '#49c6df',
  '#4fca99',
  '#eaa557',
  '#e879ae',
  '#7e9cf1',
  '#b88579',
  '#79bb67',
  '#aa65f4',
  '#ce8bd6',
]
const lightPalette = [
  '#6543b8',
  '#087d99',
  '#137b5c',
  '#9f540c',
  '#a43671',
  '#3759ab',
  '#966145',
  '#487d26',
  '#7441b1',
  '#a04798',
]
type Filter = 'all' | 'carrier' | 'mesh' | 'international'
const filters: [Filter, string][] = [
  ['all', '全部'],
  ['carrier', '三网回程'],
  ['mesh', 'VPS互联'],
  ['international', '国际节点'],
]

type MetricKey = keyof Metrics
const resourceModes: { title: string; unit: string; lines: [MetricKey, string][] }[] = [
  {
    title: 'CPU',
    unit: '%',
    lines: [
      ['cpu', 'CPU 平均'],
      ['cpu_max', 'CPU 峰值'],
    ],
  },
  {
    title: '内存 / Swap',
    unit: 'byte',
    lines: [
      ['mem_used', '内存使用'],
      ['swap_used', 'Swap 使用'],
      ['disk_used', '磁盘使用'],
    ],
  },
  {
    title: '网络速率',
    unit: 'speed',
    lines: [
      ['net_rx', '入站平均'],
      ['net_tx', '出站平均'],
      ['net_rx_max', '入站峰值'],
      ['net_tx_max', '出站峰值'],
    ],
  },
  {
    title: '连接 / 进程',
    unit: '',
    lines: [
      ['tcp', 'TCP 连接'],
      ['udp', 'UDP 套接字'],
      ['procs', '进程数'],
    ],
  },
]

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const safeText = (input: string) => input.replace(/[{}|\r\n]/g, ' ')
const formatTime = (value: number) => (Math.abs(value) <= 8640000000000 ? dateFormat.format(value * 1000) : '—')

function grid(
  tone: 'dark' | 'light',
  unit: string,
  timeStamps: number[],
  names: string[],
): EChartsCoreOption & { tooltip: Record<string, unknown>; series?: Record<string, unknown>[] } {
  const ink = tone === 'light' ? '#4c466a' : '#b6b4d0'
  const line = tone === 'light' ? '#8175a732' : '#9691c428'
  return {
    animation: false,
    color: tone === 'light' ? lightPalette : palette,
    textStyle: {
      fontFamily: '"Space Grotesk Variable", "Noto Sans CJK SC", "Noto Color Emoji", system-ui, sans-serif',
      color: ink,
    },
    aria: { enabled: true },
    grid: { left: 65, right: 21, top: 21, bottom: 61 },
    xAxis: {
      type: 'category',
      data: timeStamps,
      boundaryGap: false,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: line } },
      axisLabel: { color: ink, hideOverlap: true, formatter: (value: string) => formatTime(Number(value)) },
    },
    yAxis: {
      type: 'value',
      min: 0,
      splitLine: { lineStyle: { color: line, type: 'dashed' } },
      axisLabel: {
        color: ink,
        formatter: (value: number) =>
          unit === 'byte'
            ? bytes(value)
            : unit === 'speed'
              ? bytes(value, true)
              : `${value}${unit ? ' ' + unit : ''}`,
      },
    },
    legend: {
      type: 'scroll',
      data: names,
      bottom: 8,
      left: 13,
      right: 13,
      textStyle: { color: ink },
      pageTextStyle: { color: ink },
      pageIconColor: ink,
      itemHeight: 8,
      itemWidth: 13,
    },
    tooltip: {
      trigger: 'axis',
      renderMode: 'richText',
      confine: true,
      borderWidth: 1,
      borderColor: line,
      backgroundColor: tone === 'light' ? 'rgba(250,248,255,.97)' : 'rgba(23,23,46,.96)',
      textStyle: { color: tone === 'light' ? '#272045' : '#eeeaff', fontSize: 12 },
      axisPointer: { type: 'line', lineStyle: { type: 'dashed', color: ink } },
    },
  }
}

function pingOptions(series: ReturnType<typeof pingSeries>, tone: 'dark' | 'light', step: number | undefined) {
  const timeSet = new Set(series.flatMap((line) => line.points.map((point) => point.ts)))
  const sorted = [...timeSet].sort((a, b) => a - b)
  const ts = sorted.flatMap((time, i) =>
    step && i > 0 && time - sorted[i - 1] > step * 1.5 ? [sorted[i - 1] + step, time] : [time],
  )
  const names = series.map((line) =>
    series.some((other) => other.id !== line.id && other.name === line.name)
      ? `${line.name} · #${line.id}`
      : line.name,
  )
  const index = series.map((line) => new Map(line.points.map((point) => [point.ts, point])))
  const option = grid(tone, 'ms', ts, names)
  const colors = tone === 'dark' ? palette : lightPalette
  const val = (map: Map<number, Ping>, time: number) => map.get(time)
  option.tooltip.formatter = (params: { axisValue: string; dataIndex: number }[]) => {
    const time = Number(params[0]?.axisValue)
    if (!finite(time)) return ''
    const data = series.flatMap((_, i) => {
      const point = index[i].get(time)
      return point
        ? [
            `${safeText(names[i])}  ${latencyText(point.latency)}  ·  ${jitterText(point.band)}  ·  丢包 ${lossText(point.loss ?? 0)}`,
          ]
        : []
    })
    return [
      formatTime(time),
      ...data.slice(0, 13),
      ...(data.length > 13 ? [`另有 ${data.length - 13} 条探针`] : []),
    ].join('\n')
  }
  option.series = series.flatMap((line, i) => {
    const map = index[i],
      color = colors[i % colors.length]
    const stack = 'band-' + line.id
    const main = {
      id: line.id,
      name: names[i],
      type: 'line',
      showSymbol: ts.length < 3,
      smooth: true,
      symbolSize: 5,
      itemStyle: { color },
      lineStyle: { color, width: 1.6 },
      data: ts.map((time) => val(map, time)?.latency ?? null),
      z: 3,
    }
    if (!line.points.some((point) => point.band)) return [main]
    const shade = {
      type: 'line',
      name: names[i],
      stack,
      showSymbol: false,
      silent: true,
      lineStyle: { opacity: 0 },
      emphasis: { disabled: true },
      tooltip: { show: false },
      z: 1,
    }
    return [
      main,
      { ...shade, id: stack + '-low', data: ts.map((time) => val(map, time)?.band?.[0] ?? null) },
      {
        ...shade,
        id: stack + '-high',
        areaStyle: { color, opacity: 0.16 },
        data: ts.map((time) => {
          const band = val(map, time)?.band
          return band ? band[1] - band[0] : null
        }),
      },
    ]
  })
  return option
}

function metricOptions(history: History, index: number, tone: 'dark' | 'light') {
  const mode = resourceModes[index]
  const records = new Map(history.metrics.map((row) => [row.ts as number, row]))
  const sorted = [...records.keys()].sort((a, b) => a - b)
  const ts = sorted.flatMap((time, i) =>
    history.step && i > 0 && time - sorted[i - 1] > history.step * 1.5
      ? [sorted[i - 1] + history.step, time]
      : [time],
  )
  const lines = mode.lines.filter(([key]) => history.metrics.some((row) => finite(row[key])))
  const option = grid(
    tone,
    mode.unit,
    ts,
    lines.map(([, name]) => name),
  )
  option.series = lines.map(([key, name]) => ({
    type: 'line',
    name,
    data: ts.map((time) => records.get(time)?.[key] ?? null),
    showSymbol: ts.length < 3,
    smooth: true,
    lineStyle: { width: 1.8, type: key.endsWith('_max') ? 'dashed' : 'solid' },
  }))
  return option
}

function useHistory(id: Id, hours: number, series: 'ping' | 'metrics', refresh: number) {
  const visible = useVisible()
  const [value, setValue] = useState<{ key: string; data?: History; error?: string }>({ key: '' })
  const key = JSON.stringify([id, hours, series, refresh])
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const update = () => {
      void fetchHistory(
        id,
        hours,
        Math.min(840, Math.max(180, Math.floor(innerWidth / 1.7))),
        series,
        controller.signal,
      )
        .then((data) => {
          if (!controller.signal.aborted && !document.hidden) setValue({ key, data })
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted && !document.hidden) setValue({ key, error: (cause as Error).message })
        })
        .finally(() => {
          if (!controller.signal.aborted) timer = setTimeout(update, 60_000)
        })
    }
    update()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [key, id, hours, series, visible])
  return value.key === key ? value : { key }
}

export function HistoryPanel({
  node,
  nodes,
  days,
  tone,
  kind = 'ping',
  mappingText = '{}',
  refresh = 0,
}: {
  node: Node
  nodes: Node[]
  days: unknown
  tone: 'dark' | 'light'
  kind?: 'metrics' | 'ping'
  mappingText?: string
  refresh?: number
}) {
  const windows = historyWindows(days)
  const [requested, setRequested] = useState(6)
  const hours = windows.includes(requested) ? requested : windows.includes(6) ? 6 : windows[windows.length - 1]
  const [filter, setFilter] = useState<Filter>('all')
  const [mode, setMode] = useState(0)
  const { data, error } = useHistory(node.id, hours, kind, refresh)
  const mapping = useMemo(() => jsonObject(mappingText), [mappingText])
  const sourceNames = JSON.stringify(nodes.map((node) => [node.id, node.name]))
  const stableNodes = useMemo<Node[]>(
    () =>
      (JSON.parse(sourceNames) as [Id, string][]).map(([id, name]) => ({ id, name, online: true, metrics: null })),
    [sourceNames],
  )
  const stableSource = stableNodes.find((item) => item.id === node.id) ?? node
  const option = useMemo(() => {
    if (!data) return
    if (kind === 'metrics') return data.metrics.length ? metricOptions(data, mode, tone) : undefined
    const series = pingSeries(data.ping, data.probes).filter((probe) => {
      if (filter === 'all') return true
      const category = categoryFor(probe, stableSource, stableNodes, mapping)
      return filter === 'carrier' ? ['ct', 'cu', 'cm'].includes(category) : filter === category
    })
    return series.length ? pingOptions(series, tone, data.step) : undefined
  }, [data, filter, kind, tone, mode, mapping, stableNodes, stableSource])
  const title = kind === 'ping' ? '回程延迟历史' : '资源使用历史'

  return (
    <Glass className="history">
      <div className="history-head">
        <h3>{title}</h3>
        <div className="segmented scroll-x" aria-label="历史时间范围">
          {windows.map((value) => (
            <button key={value} aria-pressed={value === hours} onClick={() => setRequested(value)}>
              {historyLabel(value)}
            </button>
          ))}
        </div>
      </div>
      <div className="history-filters segmented scroll-x" aria-label={kind === 'ping' ? '探针类别' : '资源类别'}>
        {kind === 'ping'
          ? filters.map(([key, label]) => (
              <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>
                {label}
              </button>
            ))
          : resourceModes.map(({ title }, index) => (
              <button key={title} aria-pressed={index === mode} onClick={() => setMode(index)}>
                {title}
              </button>
            ))}
      </div>
      {error ? (
        <div className="chart-empty" role="status">
          {error}
        </div>
      ) : option && (option.series?.length ?? 0) > 0 ? (
        <Suspense fallback={<div className="chart-empty">正在加载图表…</div>}>
          <Chart option={option} label={`${node.name} · ${title}`} />
        </Suspense>
      ) : (
        <div className="chart-empty">{data ? '此范围暂无数据' : '正在读取历史数据…'}</div>
      )}
    </Glass>
  )
}
