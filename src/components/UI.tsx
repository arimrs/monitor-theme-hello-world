import { useEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { fields } from '../lib/config'
import type { GlobeMode } from '../lib/types'

export function Glass({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`glass ${className}`}
      {...props}
      onPointerMove={(event) => {
        if (event.pointerType === 'touch') return
        const box = event.currentTarget.getBoundingClientRect()
        event.currentTarget.style.setProperty('--mx', `${event.clientX - box.left}px`)
        event.currentTarget.style.setProperty('--my', `${event.clientY - box.top}px`)
        props.onPointerMove?.(event)
      }}
    />
  )
}

export function SectionHeading({
  count,
  title,
  aside,
  id,
}: {
  count?: number
  title: string
  aside?: ReactNode
  id?: string
}) {
  return (
    <div className="section-heading" id={id}>
      <h2>
        {title} {count !== undefined && <span className="section-count">{count}</span>}
      </h2>
      {aside && <div className="section-aside">{aside}</div>}
    </div>
  )
}

export function Modes({
  value,
  onChange,
  compact = false,
}: {
  value: GlobeMode
  onChange: (mode: GlobeMode) => void
  compact?: boolean
}) {
  const options = fields.find((field) => field.key === 'globeMode')?.options
  if (compact)
    return (
      <div className="hud stage-switch visual-switch" aria-label="地球模式">
        {options?.map((option) => (
          <button
            key={option.value}
            title={option.label}
            aria-label={option.label}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value as GlobeMode)}
          >
            {option.label.replace('3D ', '').replace('地球', '').replace('2D 互联地图', '2D')}
          </button>
        ))}
      </div>
    )
  return (
    <select
      aria-label="地球模式"
      className="control mode-select"
      value={value}
      onChange={(event) => onChange(event.target.value as GlobeMode)}
    >
      {fields
        .find((field) => field.key === 'globeMode')
        ?.options?.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
    </select>
  )
}

export function Chip({ children, tone = '', title }: { children: ReactNode; tone?: string; title?: string }) {
  return (
    <span className={`chip ${tone ? 'tone-' + tone : ''}`} title={title}>
      {children}
    </span>
  )
}

export function Bar({ value, color }: { value: number | null; color?: string }) {
  return (
    <div
      className="bar"
      style={{ '--bar-color': color } as CSSProperties}
      role={value === null ? undefined : 'meter'}
      aria-label={value === null ? undefined : '使用比例'}
      aria-valuenow={value ?? undefined}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <i style={{ width: `${value ?? 0}%` }} />
    </div>
  )
}

export function Drawer({
  title,
  description,
  close,
  children,
  className = '',
}: {
  title: string
  description?: string
  close: () => void
  children: ReactNode
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current
    if (!el) return
    const focused = document.activeElement
    el.showModal()
    document.body.classList.add('dialog-open')
    return () => {
      el.close()
      if (!document.querySelector('dialog[open]')) document.body.classList.remove('dialog-open')
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className={`drawer ${className}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div className="drawer-shell">
        <header className="drawer-head">
          <div>
            {description && (
              <div className="eyebrow">
                <span />
                {description}
              </div>
            )}
            <h2>{title}</h2>
          </div>
          <button className="icon-button" aria-label="关闭" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
