import { useState } from 'react'
import { Button, Checkbox, DialogPanel, RadioGroup } from '@topomare/ui'
import { firstZoom, type TileSet } from './cartography'
import type { Translate } from './records'

export interface LayerSelection {
  base: string
  terrain: string
  relief: boolean
  overlays: string[]
}

export function LayerDialog({ t, bases, options, value, apply, close }: {
  t: Translate
  bases: TileSet[]
  options: TileSet[]
  value: LayerSelection
  apply: (next: LayerSelection) => void
  close: () => void
}) {
  const [draft, setDraft] = useState(value)
  const elevation = options.filter(s => s.kind === 'dem')
  const overlays = options.filter(s => s.kind !== 'dem')
  function title(source: TileSet) {
    return <span>{source.title}
      {source.overlay?.status === 'STALE' && <strong> · {t('Out of date','Desatualizada')}</strong>}
      {firstZoom(source) > 0 && <small>{t('From zoom','A partir do zoom')} {firstZoom(source)}</small>}
    </span>
  }
  return <DialogPanel open unmountOnClose title={t('Map layers','Camadas do mapa')} onDismiss={close}
    closable={false} actions={<>
      <Button flat onClick={() => setDraft({ base: bases[0].id, terrain: '', relief: false, overlays: [] })}>
        {t('Reset','Repor')}
      </Button>
      <Button onClick={close}>{t('Cancel','Cancelar')}</Button>
      <Button variant="primary" onClick={() => apply(draft)}>{t('Apply','Aplicar')}</Button>
    </>}>
    <div className="rx-layers">
      {bases.length > 1 && <fieldset>
        <legend>{t('Base map','Mapa base')}</legend>
        <RadioGroup value={draft.base} aria-label={t('Base map','Mapa base')}
          options={bases.map(s => ({ label: title(s), value: s.id }))}
          onChange={event => setDraft({ ...draft, base: event.target.value })} />
      </fieldset>}
      {elevation.length > 0 && <fieldset>
        <legend>{t('Hillshade','Relevo sombreado')}</legend>
        <RadioGroup value={draft.terrain} aria-label={t('Hillshade','Relevo sombreado')}
          options={[{ label: t('Off','Desligado'), value: '' }, ...elevation.map(s => ({ label: title(s), value: s.id }))]}
          onChange={event => setDraft({ ...draft, terrain: event.target.value, relief: !!event.target.value && draft.relief })} />
        {draft.terrain && <Checkbox checked={draft.relief}
          onChange={event => setDraft({ ...draft, relief: event.target.checked })}>
          {t('3D terrain','Terreno 3D')}
        </Checkbox>}
      </fieldset>}
      {overlays.length > 0 && <fieldset>
        <legend>{t('Overlays','Sobreposições')}</legend>
        {overlays.map(s => <Checkbox key={s.id} checked={draft.overlays.includes(s.id)}
          onChange={event => setDraft({ ...draft, overlays: event.target.checked
            ? [...draft.overlays, s.id] : draft.overlays.filter(id => id !== s.id) })}>
          {title(s)}
        </Checkbox>)}
      </fieldset>}
    </div>
  </DialogPanel>
}
