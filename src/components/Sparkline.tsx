export function Sparkline({ values, label }: { values: (number | null)[]; label: string }) {
  const recent = values.slice(-24)
  const valid = recent.filter((n): n is number => n !== null && Number.isFinite(n))
  if (!valid.length)
    return (
      <span className="muted" aria-label={label}>
        —
      </span>
    )
  const low = Math.min(...valid),
    range = Math.max(...valid) - low
  let path = ''
  recent.forEach((value, i) => {
    if (value === null) return
    const x = 2 + (i * 92) / Math.max(1, recent.length - 1),
      y = range ? 22 - ((value - low) * 19) / range : 12
    path += (i === 0 || recent[i - 1] == null ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1) + ' '
    if (recent[i + 1] == null) path += 'l.2 0 '
  })
  return (
    <svg className="sparkline" viewBox="0 0 96 26" role="img" aria-label={label}>
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
