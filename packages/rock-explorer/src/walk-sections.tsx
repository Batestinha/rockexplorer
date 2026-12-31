import { useState } from 'react'
import { Button } from '@topomare/ui'
import { lineMetres } from '@topomare/rockexplorer/map/approach-clip'
import type { Context } from '@rock/contract'
import { currentAccess, type AccessRecord } from './access'
import { publicPlace } from './pitches'
import { useRead, type Item } from './records'
import { evidenceLabel, sectionLabel, walkEvidence } from './walk-evidence'

// Resolve only the requested public section in the current viewer or saved
// guide. A missing section must never inherit the approach's access status.
function Section({ ctx, id, tags }: { ctx: Context; id: string; tags: string[] }) {
  const valid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  const { data, loading } = useRead<Item>(ctx, valid ? '/v1/explorer/detail?' + new URLSearchParams({ id }) : null)
  const record = publicPlace(data, id, 'PATH_SEGMENT') && currentAccess(data)
    ? data.view?.record as AccessRecord | undefined : undefined
  const exact = record?.id === id && record.kind === 'PATH_SEGMENT' && currentAccess(record)
  return <li>{loading ? ctx.t('Checking section…','A verificar o troço…') :
    sectionLabel(ctx.t, tags, id, exact ? record : undefined)}</li>
}

const pageSize = 3

export function WalkSections({ ctx, item, record }: { ctx: Context; item: Item; record: AccessRecord }) {
  const [first, setFirst] = useState(0)
  const { t } = ctx
  const evidence = walkEvidence(record)
  if (!evidence || record.id !== item.id || record.kind !== 'APPROACH') return null
  const journey = item.details.journey
  const limits = journey?.reviewed ? journey : evidence
  const ids = record.segmentIds ?? []
  const offset = first < ids.length ? first : 0
  // Only measure the published line. Never add straight links over gaps or
  // use a guide estimate or the length of a cached navigation instruction.
  const length = item.geometry?.type === 'LineString' ? lineMetres(item.geometry.coordinates) : null
  const connections = [
    limits.start === 'GAP' && record.parkingId === null && t('No linked parking','Sem estacionamento associado'),
    limits.end === 'GAP' && t('No recorded connection to the destination','Sem ligação registada ao destino')
  ].filter(Boolean).join(' · ')
  return <div className="rx-walk-sections">
    <strong>{[
      length != null && Number.isFinite(length) && length > 0
        ? t('Recorded line','Linha registada') + ' · ' + Math.round(length).toLocaleString(ctx.lang) + ' m'
        : t('Walking evidence','Dados do percurso'),
      evidenceLabel(t, evidence.basis)
    ].join(' · ')}</strong>
    {connections && <div>{connections}</div>}
    {!!ids.length && <>
      <div>{t('Recorded sections','Troços registados')}</div>
      <ol start={offset + 1}>{ids.slice(offset, offset + pageSize).map(id =>
        <Section key={id} id={id} ctx={ctx} tags={evidence.tags} />)}</ol>
      {offset > 0 && <Button onClick={() => setFirst(offset - pageSize)}>{t('Previous sections','Troços anteriores')}</Button>}
      {offset + pageSize < ids.length && <Button onClick={() => setFirst(offset + pageSize)}>{t('More sections','Mais troços')}</Button>}
    </>}
  </div>
}
