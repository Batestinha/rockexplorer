import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '@topomare/ui'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import type { Context, ExploreTool } from '@rock/contract'
import { nextSheetStop, sheetStops, type SheetStop } from './tool-sheet'

/**
 * The surface a contextual tool opens in: a side panel beside the map on a desktop, a bottom sheet over it on a phone.
 * The map, the selection and the record underneath stay mounted, so closing the tool returns to exactly the same place.
 */
export function ToolPanel({ ctx, tool, compact, canvas }: { ctx: Context; tool: ExploreTool; compact: boolean; canvas: boolean }) {
  const { t } = ctx
  const [stop, setStop] = useState<SheetStop>('half')
  const [drag, setDrag] = useState<number>()
  const panel = useRef<HTMLElement>(null)
  const origin = useRef<{ y: number; height: number } | undefined>(undefined)
  useLayoutEffect(() => { setStop('half') }, [tool.page])
  useEffect(() => { panel.current?.focus({ preventScroll: true }) }, [tool.page])
  useEffect(() => {
    // Escape leaves the tool like Back does, unless a dialog or an input handled it first.
    function key(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target?.closest('[role=dialog],[role=menu],[data-ui=modal]')) return
      event.preventDefault()
      tool.close()
    }
    const node = panel.current
    node?.addEventListener('keydown', key)
    return () => node?.removeEventListener('keydown', key)
  }, [tool])
  const grab = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!compact || !panel.current) return
    origin.current = { y: event.clientY, height: panel.current.getBoundingClientRect().height }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!origin.current) return
    const height = origin.current.height + origin.current.y - event.clientY
    if (Math.abs(origin.current.y - event.clientY) > 6) setDrag(Math.max(56, height))
  }
  const release = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = origin.current
    origin.current = undefined
    if (!start) return
    if (drag === undefined) { setStop(nextSheetStop(stop)); return }
    const available = panel.current?.parentElement?.getBoundingClientRect().height ?? window.innerHeight
    const stops = sheetStops(available)
    const nearest = (Object.keys(stops) as SheetStop[]).reduce((best, key) =>
      Math.abs(stops[key] - drag) < Math.abs(stops[best] - drag) ? key : best, 'half' as SheetStop)
    setDrag(undefined)
    setStop(nearest)
    event.currentTarget.releasePointerCapture?.(event.pointerId)
  }
  const expanded = stop === 'full'
  return <section ref={panel} className="rx-tool" tabIndex={-1} aria-label={tool.title} data-tool={tool.page}
    data-stop={compact ? stop : undefined} data-canvas={canvas || undefined}
    style={compact && drag !== undefined ? { flexBasis: drag + 'px' } : undefined}>
    {compact && <button type="button" className="rx-grip" aria-label={expanded
      ? t('Show the map', 'Mostrar o mapa') : t('Expand panel', 'Expandir painel')} aria-expanded={expanded}
      onPointerDown={grab} onPointerMove={move} onPointerUp={release} onPointerCancel={() => { origin.current = undefined; setDrag(undefined) }}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setStop(nextSheetStop(stop)) } }}>
      <span aria-hidden="true" /></button>}
    <div className="rx-meta">
      <strong>{tool.title}</strong>
      {compact && <Button flat icon={expanded ? <ChevronDown /> : <ChevronUp />}
        aria-label={expanded ? t('Show the map', 'Mostrar o mapa') : t('Expand panel', 'Expandir painel')}
        onClick={() => setStop(expanded ? 'half' : 'full')} />}
      <Button flat icon={<X />} aria-label={t('Close tool', 'Fechar ferramenta')} onClick={tool.close} />
    </div>
    <div className="rx-scroll rx-tool-body">{tool.node}</div>
  </section>
}
