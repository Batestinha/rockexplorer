import type {PitchLink} from './pitch-directory'
import {pitchTitle} from './pitches'
import { qualityOf } from '@topomare/rockexplorer/climbing/explorer-filters'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { useState, type ReactNode } from 'react'
import { Button } from '@topomare/ui'
import { ChevronRight, HelpCircle } from 'lucide-react'
import type { Context } from '@rock/contract'
import { ancestors, lineAccuracy, grade, label, marked, placeUnknown, placeUnknownLabel, unlocated, type Entry, type Item, type Translate } from './records'
import { givenApproachName } from '@topomare/rockexplorer/climbing/approach-name'
import { Cover } from './gallery'

export function Mark({ t }: { t: Translate }) {
  const hint = t('Unverified','Por confirmar')
  return <span className="rx-mark" title={hint}><HelpCircle size={15} role="img" aria-label={hint} /></span>
}

/** A place can identify an unnamed approach even when its endpoints are unverified. */
export function entryName(entry: Entry, t: Translate) {
  if (entry.kind === 'APPROACH' && !givenApproachName(entry.name)) {
    const { sectorName, parkingName } = 'details' in entry ? (entry as Item).details : entry as { sectorName?: string; parkingName?: string }
    if (sectorName) return t('Approach · ','Aproximação · ') + sectorName
    if (parkingName) return t('Approach · Parking · ','Aproximação · Estacionamento · ') + parkingName
  }
  return pitchTitle(entry,('view' in entry ? (entry as Item).view?.record?.printedLabel : undefined) ?? entry.printedLabel) || label(t, entry.kind)
}
export function Name({ entry, t }: { entry: Entry; t: Translate }) {
  return <>{entryName(entry, t)}{marked(entry,'name') && <Mark t={t} />}</>
}

/** A cover can replace the list icon. Keep the printed reference beside the name. */
export function guideLabel(item: Item) {
  const code = item.view?.record?.printedLabel ?? item.printedLabel ?? item.details?.printedLabel
  return code && code !== pitchTitle(item,code) ? code : undefined
}

export function GuideName({ item, t }: { item: Item; t: Translate }) {
  const code = guideLabel(item)
  if(item.kind==='ROUTE' && code && (!item.name || item.name==='Unnamed climb · '+code))
    return <>{code}{marked(item,'name') && <Mark t={t} />}</>
  return <>{code && <><span className='rx-guide-label' title={t('Guide label','Referência do guia')}>{code}</span>{' '}</>}<Name entry={item} t={t}/></>
}

export function Crumbs({ item, ctx }: { item: Item; ctx: Context }) {
  const path = ancestors(item)
  if (placeUnknown(item)) return <small>{placeUnknownLabel(ctx.t)}</small>
  if (!path.length) return null
  return <nav className="rx-crumbs" aria-label={ctx.t('Hierarchy','Hierarquia')}>
    {path.map(part => <button key={part.id} type="button" onClick={() => ctx.navigate('explore', { selected: part.id })}>
      <ObjectIcon kind={part.kind} context="inline" /><Name entry={part} t={ctx.t} />
      {part.id === item.details.climb?.rockId && marked(item, 'climb','rockId') && <Mark t={ctx.t} />}
      <ChevronRight aria-hidden size={14} />
    </button>)}
  </nav>
}

export function RouteFacts({context,entry,t}:{context:Entry['routeContext'];entry:Entry|undefined;t:Translate}){
  if(!context)return null
  const {discipline,classifications,noUnconditionalGrade,options}=context
  return <span className="rx-route-facts">
    {discipline && <strong>{label(t,discipline)}{entry&&marked(entry,'information','disciplines')&&<Mark t={t}/>}</strong>}
    {!!classifications.length && <span>{classifications.join(' · ')}{entry&&marked(entry,'information','classifications')&&<Mark t={t}/>}</span>}
    {noUnconditionalGrade && <strong>{t('No unconditional grade','Sem grau incondicional')}</strong>}
    {options.map(({condition,system,value},i)=><span key={i}>
      <b>{condition}</b> · <span className="rx-grade">{system} {value}</span>
    </span>)}
    {entry&&marked(entry,'information','gradeApplications')&&<Mark t={t}/>}
  </span>
}

export function Row({ entry, ctx, onChoose, active = false, nested, note, pitch, disabled }: {
  entry: Item | Entry; ctx: Context; onChoose: () => void; active?: boolean; nested?: boolean; note?: string | undefined; pitch?:PitchLink | undefined; disabled?: boolean
}) {
  const { t } = ctx
  const item = 'details' in entry ? entry : null
  const icon = (context: "type" | "row") => <ObjectIcon kind={entry.kind} context={context} mix={item?.details.disciplineMix} lang={ctx.lang} />
  const context=item?.details.routeContext??entry.routeContext
  const difficulty = context?.noUnconditionalGrade?null:item ? grade(item) : entry.grade
  const path = item ? ancestors(item) : []
  const quality = qualityOf(item?.details)
  const title=pitch && pitch.pitch.name===entry.name ? pitch.pitch : entry
  const fallback = entry.printedLabel || icon('row')
  return <button type="button" className="rx-row" aria-current={active || undefined} disabled={disabled} onClick={onChoose}>
    <span className="rx-icon">
      {item ? <Cover key={item.id} item={item} fallback={fallback} /> : fallback}
    </span>
    <span className="rx-entry">
      {nested && item?.hasChildren && path.length > 0 && <small className="rx-trail">{path.map(part=>entryName(part,t)).join(' › ')}</small>}
      <strong>{item?.details.variantBase ? <GuideName item={item} t={t} /> : <Name entry={title} t={t} />}</strong>
      <RouteFacts context={context} entry={entry} t={t}/>
      <small>{(entry.printedLabel || item) && icon('type')}{label(t,entry.kind)}
        {item?.details.variantBase && <> · {t('Variant of','Variante de')} {item.details.variantBase.name}</>}
        {pitch && <> · <Name entry={pitch.owner} t={t} />{pitch.suffix}</>}
        {!nested && path.map(part => <span key={part.id}> · <Name entry={part} t={t} /></span>)}
        {item && path.length > 0 && marked(entry,'climb','rockId') && <Mark t={t} />}
        {item && placeUnknown(item) && <> · {placeUnknownLabel(t)}</>}
        {entry.kind === 'PATH_SEGMENT'
          ? item && <> · {unlocated(item) ? t('Line unavailable','Linha indisponível') : lineAccuracy(item,t)}</>
          : (item ? unlocated(item) : entry.located === false) && <> · {t('Unlocated','Por localizar')}</>}
        {entry.kind !== 'PATH_SEGMENT' && item?.details.approximate && (item.geometry || item.extent) && <> · {t('Approximate','Aproximado')}
          {['REGION','AREA','SECTOR'].includes(item.kind)&&item.details.horizontalUncertaintyMetres!=null&&
            <> · {t('Uncertainty','Incerteza')} {item.details.horizontalUncertaintyMetres} m</>}</>}
        {quality?.stars != null && <> · ★ {Number(quality.stars.toFixed(2)).toLocaleString(ctx.lang)}{quality.outOf ? '/'+quality.outOf : ''}</>}
        {note && <> · {note}</>}
      </small>
    </span>
    {difficulty && <strong className="rx-grade">{item?.details.gradeDerived && <small>{t('From pitches','Dos largos')} </small>}{difficulty}{marked(entry,'grade') && <Mark t={t} />}</strong>}
    {!disabled && <ChevronRight className="rx-next" aria-hidden size={16} />}
  </button>
}

export function Group({ entries, ctx, title, sort, note, pitches }: {
  entries: Entry[]; ctx: Context; title: string; sort?: ReactNode; pitches?: Map<string,PitchLink> | undefined; note?: (entry: Entry) => string | undefined
}) {
  const [limit, setLimit] = useState(20)
  if (!entries.length) return null
  return <section>
    <div className="rx-heading"><h3>{title} <small>{entries.length.toLocaleString(ctx.lang)}</small></h3>{sort}</div>
    <ul className="rx-group">
      {entries.slice(0,limit).map(entry => <li key={entry.id}>
        <Row entry={entry} ctx={ctx} pitch={pitches?.get(entry.id)} note={note?.(entry)} onChoose={() => ctx.navigate('explore', { selected: entry.id })} />
      </li>)}
    </ul>
    {entries.length > limit && <Button fullWidth onClick={() => setLimit(n => n + 40)}>{ctx.t('Show more','Mostrar mais')}</Button>}
  </section>
}
