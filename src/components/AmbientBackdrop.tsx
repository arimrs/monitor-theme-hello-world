import { useEffect, useRef } from 'react'
import { siteBase } from '../lib/routes'
import type { Config } from '../lib/types'

export const imagePresets = [
  { name: '夜幕棱镜', url: siteBase + 'backgrounds/prism.webp' },
  { name: '冰川折光', url: siteBase + 'backgrounds/glacier.webp' },
  { name: '深海极光', url: siteBase + 'backgrounds/emerald.webp' },
]

export function mediaUrl(value: string) {
  if (!value.trim()) return ''
  try {
    const url = new URL(value, location.href)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : ''
  } catch {
    return ''
  }
}

export function AmbientBackdrop({ config }: { config: Config }) {
  const video = useRef<HTMLVideoElement>(null)
  const prefersQuiet = useRef(false)
  const image = config.bgType === 'image' ? mediaUrl(config.bgImageUrl) : ''
  const movie = config.bgType === 'video' ? mediaUrl(config.bgVideoUrl) : ''
  useEffect(() => {
    if (!movie || !video.current) return
    const element = video.current
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      prefersQuiet.current = media.matches
      if (document.hidden || prefersQuiet.current) element.pause()
      else void element.play().catch(() => {})
    }
    update()
    media.addEventListener('change', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      media.removeEventListener('change', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [movie])
  return (
    <>
      <div className="ambient" aria-hidden="true">
        <div className="ambient-field" data-preset={config.auroraPreset}>
          <div className="aurora-wash" />
          <div className="aurora-pooled" />
          {image && <img className="ambient-media" src={image} alt="" referrerPolicy="no-referrer" />}
          {movie && (
            <video
              ref={video}
              key={movie}
              className="ambient-media"
              src={movie}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
            />
          )}
        </div>
        <div className="ambient-overlay" />
        {config.liquidRefraction && (
          <svg className="filter-def" width="0" height="0">
            <defs>
              <filter
                id="hello-world-filter"
                x="-20%"
                y="-30%"
                width="140%"
                height="160%"
                colorInterpolationFilters="sRGB"
              >
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.018 0.041"
                  numOctaves="2"
                  seed="8"
                  result="ripple"
                />
                <feDisplacementMap
                  in="SourceGraphic"
                  in2="ripple"
                  scale="12"
                  xChannelSelector="R"
                  yChannelSelector="G"
                />
              </filter>
            </defs>
          </svg>
        )}
      </div>
      <div className="raster-screen" aria-hidden="true" />
    </>
  )
}
