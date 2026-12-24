import { useState, type ReactNode } from 'react'
import { Button } from '@topomare/ui'
import { Building2, ChevronRight, CircleParking, Footprints, HelpCircle, MapPin, Mountain, MountainSnow, Route, Shapes, Trees, Waypoints } from 'lucide-react'
import type { Context } from '@rock/contract'
import { ancestors, grade, label, marked, placeUnknown, placeUnknownLabel, unlocated, type Entry, type Item, type Translate } from './records'
import { givenApproachName } from '@topomare/rockexplorer/climbing/approach-name'
import { Cover } from './gallery'

const icons: Record<string, typeof Mountain> = {
  REGION: Trees, AREA: MountainSnow, SECTOR: Mountain, CLIFF: Mountain, BOULDER: Shapes,
  PROBLEM: Route, ROUTE: Route, PITCH: Waypoints, PARKING: CircleParking, APPROACH: Footprints, CLIMBING_FACILITY: Building2
}

export function Mark({ t }: { t: Translate }) {
  const hint = t('Unverified','Por confirmar')
  return <span className="rx-mark" title={hint}><HelpCircle size={15} role="img" aria-label={hint} /></span>
}

/** Most guides leave a walk unnamed. It is then called by where it leads, or where it starts. */
export function entryName(entry: Entry, t: Translate) {
  if (entry.kind === 'APPROACH' && !givenApproachName(entry.name)) {
    const { sectorName, parkingName } = 'details' in entry ? (entry as Item).details : entry as { sectorName?: string; parkingName?: string }
    if (sectorName) return t('Approach to ','Aproximação a ') + sectorName
    if (parkingName) return t('Approach from ','Aproximação desde ') + parkingName
  }
  return entry.name || label(t, entry.kind)
}
export function Name({ entry, t }: { entry: Entry; t: Translate }) {
  return <>{entryName(entry, t)}{marked(entry,'name') && <Mark t={t} />}</>
}

export function Crumbs({ item, ctx }: { item: Item; ctx: Context }) {
  const path = ancestors(item)
  if (placeUnknown(item)) return <small>{placeUnknownLabel(ctx.t)}</small>
  if (!path.length) return null
  return <nav className="rx-crumbs" aria-label={ctx.t('Hierarchy','Hierarquia')}>
    {path.map(part => <button key={part.id} type="button" onClick={() => ctx.navigate('explore', { selected: part.id })}>
      <Name entry={part} t={ctx.t} />
      {part.id === item.details.climb?.rockId && marked(item, 'climb','rockId') && <Mark t={ctx.t} />}
      <ChevronRight aria-hidden size={14} />
    </button>)}
  </nav>
}

export function Row({ entry, ctx, onChoose, active = false, note }: {
  entry: Item | Entry; ctx: Context; onChoose: () => void; active?: boolean; note?: string | undefined
}) {
  const { t } = ctx
  const item = 'details' in entry ? entry : null
  const Icon = icons[entry.kind] ?? MapPin
  const difficulty = item ? grade(item) : entry.grade
  const parent = item && ancestors(item).at(-1)
  const fallback = entry.printedLabel || <Icon />
  return <button type="button" className="rx-row" aria-current={active || undefined} onClick={onChoose}>
    <span className="rx-icon" aria-hidden>
      {item ? <Cover key={item.id} item={item} fallback={fallback} /> : fallback}
    </span>
    <span className="rx-entry">
      <strong><Name entry={entry} t={t} /></strong>
      <small>{label(t,entry.kind)}{parent && <> · <Name entry={parent} t={t} />{marked(entry,'climb','rockId') && <Mark t={t} />}</>}
        {item && !parent && placeUnknown(item) && <> · {placeUnknownLabel(t)}</>}
        {(item ? unlocated(item) : entry.located === false) && <> · {t('Unlocated','Por localizar')}</>}
        {item?.details.approximate && (item.geometry || item.extent) && <> · {t('Approximate','Aproximado')}</>}
        {note && <> · {note}</>}
      </small>
    </span>
    {difficulty && <strong className="rx-grade">{difficulty}{marked(entry,'grade') && <Mark t={t} />}</strong>}
    <ChevronRight className="rx-next" aria-hidden size={16} />
  </button>
}

export function Group({ entries, ctx, title, sort, note }: {
  entries: Entry[]; ctx: Context; title: string; sort?: ReactNode; note?: (entry: Entry) => string | undefined
}) {
  const [limit, setLimit] = useState(20)
  if (!entries.length) return null
  return <section>
    <div className="rx-heading"><h3>{title} <small>{entries.length.toLocaleString(ctx.lang)}</small></h3>{sort}</div>
    <ul className="rx-group">
      {entries.slice(0,limit).map(entry => <li key={entry.id}>
        <Row entry={entry} ctx={ctx} note={note?.(entry)} onChoose={() => ctx.navigate('explore', { selected: entry.id })} />
      </li>)}
    </ul>
    {entries.length > limit && <Button fullWidth onClick={() => setLimit(n => n + 40)}>{ctx.t('Show more','Mostrar mais')}</Button>}
  </section>
}
