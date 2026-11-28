import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, Clipboard, Globe2, Play, Terminal } from 'lucide-react'
import { rttLabel, rttStats, rttTone } from '../lib/cardLatency'
import { withTimeout } from '../lib/http'
import { diagnosticCommand, diagnosticTools } from '../lib/lookingGlass'
import { Glass } from './UI'

export function CopyButton({ text, children }: { text: string | (() => string); children: ReactNode }) {
  const [status, setStatus] = useState('')
  const copy = async () => {
    const contents = typeof text === 'function' ? text() : text
    try {
      await navigator.clipboard.writeText(contents)
      setStatus('已复制')
    } catch {
      const active = document.activeElement
      const field = document.createElement('textarea')
      field.value = contents
      field.className = 'lg-clipboard'
      field.readOnly = true
      document.body.append(field)
      field.select()
      try {
        setStatus(document.execCommand('copy') ? '已复制' : '复制失败')
      } catch {
        setStatus('复制失败')
      } finally {
        field.remove()
        if (active instanceof HTMLElement) active.focus({ preventScroll: true })
      }
    }
  }
  return (
    <div className="lg-copy">
      <button type="button" className="control" disabled={!text} onClick={() => void copy()}>
        <Clipboard size={14} /> {children}
      </button>
      <small role="status">{status}</small>
    </div>
  )
}

const sampleCount = 5

function VisitorPing({ url }: { url: string }) {
  const [samples, setSamples] = useState<Array<number | null>>([])
  const [running, setRunning] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const mixedContent = location.protocol === 'https:' && new URL(url).protocol === 'http:'
  const stats = rttStats(samples)
  const successes = samples.filter((sample) => sample !== null).length
  const scale = Math.max(stats.max ?? 0, 1)

  const run = async () => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setSamples([])
    setRunning(true)
    try {
      for (let i = 0; i < sampleCount; i++) {
        const started = performance.now()
        let rtt: number | null
        try {
          await withTimeout(
            5_000,
            (signal) =>
              fetch(url, {
                method: 'HEAD',
                mode: 'no-cors',
                cache: 'no-store',
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
                signal,
              }),
            controller.signal,
          )
          rtt = performance.now() - started
        } catch {
          rtt = null
        }
        if (controller.signal.aborted) break
        setSamples((previous) => [...previous, rtt])
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setRunning(false)
    }
  }
  return (
    <Glass className="lg-panel lg-visitor" id="lg-http">
      <div className="lg-section-head">
        <div>
          <h2>
            <Globe2 size={18} /> 访客 HTTP 测速
          </h2>
          <p>{new URL(url).hostname} · 浏览器 HTTP Ping · 5 次采样</p>
        </div>
        <button className="control lg-primary" disabled={running || mixedContent} onClick={() => void run()}>
          <Play size={14} /> {running ? `测试中 ${samples.length}/${sampleCount}` : '开始测速'}
        </button>
      </div>
      <dl className="lg-probe-stats">
        {(
          [
            ['最小', stats.min],
            ['平均', stats.avg],
            ['最大', stats.max],
            ['抖动', stats.jitter],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{rttLabel(value ?? undefined)}</dd>
          </div>
        ))}
      </dl>
      <ol className="lg-ping-bars" aria-label="五次 HTTP 响应时间">
        {Array.from({ length: sampleCount }, (_, index) => {
          const sample = samples[index]
          const label = sample === null ? '失败' : rttLabel(sample)
          return (
            <li key={index} data-signal={rttTone(sample)} title={`第 ${index + 1} 次 · ${label}`}>
              <div>
                <i style={{ height: sample == null ? '5px' : `max(5px, ${(sample / scale) * 100}%)` }} />
              </div>
              <b>{label}</b>
              <small>{index + 1}</small>
            </li>
          )
        })}
      </ol>
      <p className="lg-empty" role="status">
        {mixedContent
          ? 'HTTPS 页面需要配置 HTTPS 地址才能测速。'
          : !running && samples.length
            ? `收到 ${successes}/${sampleCount} 次响应。跨域响应仅用于计时。`
            : '跨域测试可记录响应耗时，HTTP 状态码由浏览器隐藏。'}
      </p>
    </Glass>
  )
}

export function ExternalLookingGlass({ url }: { url?: string }) {
  const [tool, setTool] = useState<(typeof diagnosticTools)[number]>('ping')
  const [target, setTarget] = useState('')
  const [embedded, setEmbedded] = useState(false)
  const command = diagnosticCommand(tool, target)
  const urlInfo = url ? new URL(url) : undefined
  const canEmbed = !!urlInfo && (location.protocol !== 'https:' || urlInfo.protocol === 'https:')
  return (
    <div className="lg-external">
      <VisitorPing url={url ?? location.origin + '/'} />
      <Glass className="lg-panel lg-command" id="lg-command">
        <div className="lg-section-head">
          <div>
            <h2>
              <Terminal size={18} /> 命令生成器
            </h2>
            <p>Linux 终端</p>
          </div>
        </div>
        <div className="lg-command-inputs">
          <div className="segmented" aria-label="诊断工具">
            {diagnosticTools.map((value) => (
              <button key={value} aria-pressed={tool === value} onClick={() => setTool(value)}>
                {value}
              </button>
            ))}
          </div>
          <label className="lg-picker">
            <span className="input-label">目标 IP 或域名</span>
            <input
              className="control"
              type="text"
              placeholder={urlInfo?.hostname ?? 'example.com'}
              value={target}
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={!!target.trim() && !command}
              onChange={(event) => setTarget(event.target.value)}
            />
          </label>
          <code className="lg-command-output">
            {command ?? (target.trim() ? '请输入有效的 IP 或域名' : '输入目标以生成命令')}
          </code>
        </div>
        <div className="lg-controls">
          <CopyButton text={command ?? ''}>复制命令</CopyButton>
          {url && <a href={url} className="control lg-primary" target="_blank" rel="noopener noreferrer">
            打开外部 LG <ArrowUpRight size={14} />
          </a>}
          {canEmbed && (
            <button className="control" aria-expanded={embedded} onClick={() => setEmbedded(!embedded)}>
              {embedded ? '关闭内嵌' : '内嵌打开'}
            </button>
          )}
        </div>
        {canEmbed && embedded && (
          <>
            <p className="lg-empty">如站点限制内嵌，可使用「打开外部 LG」。</p>
            <iframe
              title="外部 Looking Glass"
              src={url}
              sandbox="allow-scripts allow-forms"
              referrerPolicy="no-referrer"
            />
          </>
        )}
        {!url && <p className="lg-empty">此节点尚未配置外部 LG 地址。HTTP 测速使用当前站点。</p>}
      </Glass>
    </div>
  )
}
