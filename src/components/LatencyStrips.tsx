import { memo, useMemo } from 'react'
import { bucketLossTone, lossLabel, lossTone, rttLabel, rttTone, summarizeLatency } from '../lib/cardLatency'
import type { Probe } from '../lib/mesh'

const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' })

export const LatencyStrips = memo(function LatencyStrips({
  label,
  probe,
  details = false,
}: {
  label: string
  probe?: Probe
  details?: boolean
}) {
  const { buckets, latest, loss, min, avg, max, jitter } = useMemo(
    () => summarizeLatency(probe?.points, probe?.step),
    [probe],
  )
  const stats = [
    ['最小', min],
    ['平均', avg],
    ['最大', max],
    ['抖动', jitter],
  ] as const
  return (
    <div className="latency-reading">
      <div className="latency-row">
        <div className="latency-column">
          <div className="latency-head">
            <span title={probe?.name ?? label}>{label}</span>
            <b data-signal={rttTone(latest)} title="最近时延" aria-label={`最近时延 ${rttLabel(latest)}`}>
              {rttLabel(latest)}
            </b>
          </div>
          <div className="latency-strip" role="img" aria-label="时延历史，从左到右由旧到新">
            {buckets.map((bucket, index) => (
              <span
                key={index}
                data-signal={rttTone(bucket?.rtt)}
                title={bucket ? `${time.format(bucket.ts * 1000)} · RTT ${rttLabel(bucket.rtt)}` : '无样本'}
              />
            ))}
          </div>
        </div>
        <div className="latency-column">
          <div className="latency-head latency-loss">
            {details && <span>丢包率</span>}
            <b
              data-signal={lossTone(loss)}
              title="近期平均丢包率"
              aria-label={`近期平均丢包率 ${lossLabel(loss)}`}
            >
              {lossLabel(loss)}
            </b>
          </div>
          <div className="latency-strip" role="img" aria-label="丢包历史，从左到右由旧到新">
            {buckets.map((bucket, index) => (
              <span
                key={index}
                data-signal={bucketLossTone(bucket?.loss)}
                title={
                  bucket ? `${time.format(bucket.ts * 1000)} · 丢包 ${lossLabel(bucket.loss)}` : '无样本'
                }
              />
            ))}
          </div>
        </div>
      </div>
      {details && (
        <dl className="lg-probe-stats">
          {stats.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{rttLabel(value ?? undefined)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
})
