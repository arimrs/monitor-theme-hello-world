import { currency, expiryLabel, type Finance } from '../lib/finance'
import type { BillingVisibility } from '../lib/types'
import { Bar, Chip } from './UI'

export function NodeFinance({
  data, full = false, canShowFinance, canShowExpiry,
}: BillingVisibility & { data: Finance; full?: boolean }) {
  if (!canShowFinance && !canShowExpiry) return null
  const { days, renew, expire, price, code, label, cnyRemaining, remaining, inferredRenew, fraction } = data
  return (
    <div className={`node-finance ${full ? 'node-finance-full' : ''}`}>
      <div className="finance-price">
        {canShowFinance && <span>
          {price > 0 ? (
            <>
              {currency(price, code)} <small>/ {label}</small>
            </>
          ) : (
            <small>账单未设置</small>
          )}
        </span>}
        {canShowExpiry && <Chip tone={days !== null && days < 0 ? 'rose' : days !== null && days <= 7 ? 'amber' : 'violet'}>
          {expiryLabel(days)}
        </Chip>}
      </div>
      {canShowExpiry && <div className="finance-dates">
        <span title={inferredRenew ? '按到期日期和付款周期推算' : undefined}>
          {inferredRenew ? '推算续费' : '续费'} <b>{renew || '—'}</b>
        </span>
        <span>
          到期 <b>{expire || '—'}</b>
        </span>
      </div>}
      {canShowExpiry && <div className="finance-progress">
        <span>周期消耗</span>
        <Bar value={fraction === null ? null : (1 - fraction) * 100} />
        <small>{fraction === null ? '—' : `${Math.round((1 - fraction) * 100)}%`}</small>
      </div>}
      {canShowFinance && <div className="finance-left">
        <span>剩余价值</span>
        <strong>{price > 0 && fraction !== null ? currency(remaining, code) : '—'}</strong>
        {price > 0 && fraction !== null && code !== 'CNY' && (
          <small>{cnyRemaining === null ? '缺少汇率' : `≈ ${currency(cnyRemaining, 'CNY')}`}</small>
        )}
      </div>}
    </div>
  )
}
