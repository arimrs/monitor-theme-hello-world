import { useEffect, useRef } from 'react'
import { init, use, type EChartsCoreOption } from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, TooltipComponent, AriaComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([LineChart, GridComponent, LegendComponent, TooltipComponent, AriaComponent, CanvasRenderer])

export default function Chart({ option, label }: { option: EChartsCoreOption; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const instance = useRef<ReturnType<typeof init> | undefined>(undefined)
  useEffect(() => {
    if (!ref.current) return
    const chart = init(ref.current, undefined, {
      renderer: 'canvas',
      devicePixelRatio: Math.min(devicePixelRatio || 1, 2.5),
    })
    instance.current = chart
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(ref.current)
    return () => {
      observer.disconnect()
      chart.dispose()
      instance.current = undefined
    }
  }, [])
  useEffect(() => {
    instance.current?.setOption(option, { notMerge: true })
  }, [option])
  return <div ref={ref} className="echart" role="img" aria-label={label} />
}
