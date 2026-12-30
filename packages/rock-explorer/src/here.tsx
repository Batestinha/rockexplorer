import { formationPitches } from './pitch-directory'
import { usePitchDirectory } from './use-pitch-directory'
import { useState } from 'react'
import type { Context } from '@rock/contract'
import { sortChildren, type ChildSort } from '@topomare/rockexplorer/climbing/explorer-browse'
import { Group } from './entries'
import { isClimb, type Entry, type Item } from './records'

const places = ['REGION','AREA','SECTOR'], rocks = ['BOULDER','CLIFF']
/** What a place holds, by what it is: narrower places, rocks, climbs, then landmarks. */
export function Here({ ctx, item, entries }: { ctx: Context; item: Item; entries: Entry[] }) {
  const { t } = ctx
  const facts = item.details.childFacts ?? {}
  const showPitches=item.kind!=='ROUTE' && entries.some(e=>e.kind==='PITCH')
  const directory=usePitchDirectory(ctx,[],showPitches?item.id:undefined)
  const climbs = entries.filter(e => isClimb(e.kind) && e.kind!=='PITCH')
  const has = (key: 'order' | 'grade' | 'quality') => climbs.some(e => facts[e.id]?.[key] != null)
  const [chosen, choose] = useState<ChildSort>()
  // A route's pitches keep the order they are climbed in.
  if (item.kind === 'ROUTE') return <Group entries={entries} ctx={ctx} title={t('Pitches','Largos')} />
  const options: [ChildSort, string][] = [
    ...(has('order') ? [['ORDER', t('Number','Número')] as [ChildSort, string]] : []), ['NAME', t('Name','Nome')],
    ...(has('grade') ? [['GRADE', t('Grade','Grau')] as [ChildSort, string]] : []),
    ...(has('quality') ? [['QUALITY', t('Quality','Qualidade')] as [ChildSort, string]] : [])
  ]
  const sort = chosen ?? options[0]![0]
  const ordered=sortChildren(climbs,facts,sort)
  const routeIds=new Set(ordered.filter(e=>e.kind==='ROUTE').map(r=>r.id))
  const links=new Map([...(directory.data??[])].filter(([,link])=>routeIds.has(link.owner.id)))
  const pitches=formationPitches(entries,ordered,links)
  const named = (kinds: (kind: string) => boolean) => sortChildren(entries.filter(e => kinds(e.kind)), facts, 'ORDER')
  const held = new Set(entries.filter(e => places.includes(e.kind)).map(e => e.kind))
  return <>
    <Group entries={named(kind => places.includes(kind))} ctx={ctx} title={held.size > 1 ? t('Areas and sectors','Zonas e setores') : held.has('SECTOR') ? t('Sectors','Setores') : t('Areas','Zonas')} />
    <Group entries={named(kind => rocks.includes(kind))} ctx={ctx} title={t('Boulders and cliffs','Blocos e falésias')} />
    <Group entries={ordered} ctx={ctx} title={t('Climbs','Escaladas')}
      note={entry => { const quality = facts[entry.id]?.quality; return quality ? '★ ' + quality : undefined }}
      sort={climbs.length > 1 && options.length > 1 && <label className="rx-sort"><span>{t('Order','Ordem')}</span>
        <select value={sort} onChange={event => choose(event.target.value as ChildSort)}>
          {options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select></label>} />
    <Group entries={pitches} ctx={ctx} title={t('Pitches','Largos')} pitches={links} />
    <Group entries={named(kind => kind === 'PATH_SEGMENT')} ctx={ctx} title={t('Path segments','Troços de caminho')} />
    <Group entries={named(kind => kind !== 'PATH_SEGMENT' && !places.includes(kind) && !rocks.includes(kind) && !isClimb(kind))} ctx={ctx} title={t('Also here','Também neste local')} />
  </>
}
