import {advisoryLinks,matchesNoticeCitation,noticeCatalogue,type NoticeCitation,type ObservationLink} from '@topomare/rockexplorer/climbing/notice-citation'
import {accessRules as rules,walkingAllowed,accessDecision,stopsNavigation,publicPlace,formationRef} from './pitches'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { useState } from 'react'
import { Alert, Button, Tag } from '@topomare/ui'
import { ChevronRight } from 'lucide-react'
import type { Context } from '@rock/contract'
import { accessText, passageTarget, projectPassages, separateDescription } from '@topomare/rockexplorer/climbing/access-text'
import { sha256Hex } from '@topomare/rockexplorer/climbing/unverified'
import { approachDerived } from '@topomare/rockexplorer/climbing/approach-display'
import { sectionStatus, walkEvidence } from './walk-evidence'
import { WalkSections } from './walk-sections'
import { shownPreferred } from '@topomare/rockexplorer/climbing/access-presentation'
import { accessSections, approachMode, type ApproachMode, credibleSeconds, orderWalks, readableLegs, shownMetres, type AccessRecord, type AccessSection, type Leg, type Place, type Walk } from './access'
import { useRead, ancestors, isClimb, label, marked, type Item, type Observation, type Translate, type WalkJunction } from './records'
import { Mark, Name, Row } from './entries'
import { accessDates, currentAccess, fragment, linkedParking, parkingWalks, parkingRestriction } from './access'

function gapLabel(t: Translate, start: boolean, end: boolean) {
  if (start && end) return t('Gaps at both ends','Faltam os troços inicial e final')
  if (start) return t('Gap at the start','Falta o troço inicial')
  if (end) return t('Gap before destination','Falta o troço final')
  return t('Incomplete coverage','Cobertura incompleta')
}

function passageLabel(t: Translate, status?: string) {
  if (status === 'CLOSED') return t('Closed','Encerrado')
  if (status === 'OPEN') return t('Reported open','Indicado como aberto')
  if (status === 'UNKNOWN') return t('Access unknown','Acesso desconhecido')
  return null
}

// Older saved guides and the live owner both carry a generated status line.
// Translate only that exact projection. Never rewrite a rule or guide prose.
function journeyNotice(item: Item, text: string, t: Translate) {
  if (item.kind === 'PATH_SEGMENT' || item.kind === 'PARKING') {
    const record = item.view?.record as AccessRecord | undefined
    const evidence = walkEvidence(record)
    const restriction = parkingRestriction(record)
    const status = restriction ?? evidence?.status ?? 'UNKNOWN'
    if ((restriction || evidence) && ['UNKNOWN','CLOSED','WITHHELD'].includes(status) && text === 'Access · ' + status)
      return sectionStatus(t, status)
  }
  const j = item.details.journey
  if (item.kind !== 'APPROACH' || !j?.reviewed) return text
  const prefix = [j.scope, j.start + ' → ' + j.end, j.status].join(' · ')
  const suffix = j.blocked ? 'Directions withheld' : j.navigation ? '' :
    text === prefix + ' · Disconnected or unavailable path' ? 'Disconnected or unavailable path' : 'Unverified for navigation'
  if (text !== [prefix, suffix].filter(Boolean).join(' · ')) return text
  const scope = j.scope === 'COMPLETE' ? t('Complete coverage','Cobertura completa') :
    j.scope === 'UNKNOWN' ? t('Coverage unknown','Cobertura desconhecida') : t('Partial coverage','Cobertura parcial')
  const restricted=j.start==='PARKING'&&(item.details.parkingStartBlocked||
    item.view?.access.some(e=>parkingRestriction(e)))
  const junction = t('Network junction','Cruzamento de caminhos')
  const start = j.start === 'NETWORK_JUNCTION' ? junction : j.start === 'PARKING' ? t('Car park','Estacionamento') :
    j.start === 'TRAILHEAD' ? t('Trailhead','Início do trilho') : j.start === 'UNKNOWN' ? t('Start unknown','Início desconhecido') : null
  const end = j.end === 'NETWORK_JUNCTION' ? junction : j.end === 'DESTINATION' ? t('Destination','Destino') :
    j.end === 'UNKNOWN' ? t('End unknown','Fim desconhecido') : null
  const warning = j.blocked || j.status === 'WITHHELD' ? t('Directions withheld','Indicações omitidas') :
    suffix === 'Disconnected or unavailable path' ? t('Disconnected or unavailable path','Trilho descontínuo ou indisponível') :
    !j.navigation ? t('Unverified for navigation','Não verificado para navegação') : null
  const startGap = j.start === 'GAP', endGap = j.end === 'GAP'
  return [scope, startGap || endGap ? gapLabel(t, startGap, endGap) : null,
    restricted ? t('Parking link for reference only','Ligação ao estacionamento apenas para consulta') :
      [start, end].filter(Boolean).join(' → '), restricted ? null : passageLabel(t, j.status), warning].filter(Boolean).join(' · ')
}

function junctionLabel(t: Translate, start: boolean, junction?: WalkJunction) {
  const title = start ? t('Starts at a network junction','Início num cruzamento de caminhos') :
    t('Ends at a network junction','Fim num cruzamento de caminhos')
  const path = junction?.segment
  if (!path) return title
  const name = path.current ? path.name : t('Linked path changed or unavailable','Caminho associado alterado ou indisponível')
  return [title, name].filter(Boolean).join(' · ')
}

function GapNotice({record, t, journey}: {record: AccessRecord | undefined; t: Translate; journey?: Item['details']['journey']}) {
  const info = fragment(record, journey)
  if (!info) return null
  const coverage = info.unknown && !info.startGap && !info.endGap ? t('Coverage unknown','Cobertura desconhecida') :
    gapLabel(t, info.startGap, info.endGap)
  return <small className="rx-connection-limits">{[
    info.trailhead && t('Starts at a trailhead','Partida no início do trilho'),
    coverage,
    info.startJunction && junctionLabel(t, true, journey?.reviewed ? journey.startJunction : undefined),
    info.endJunction && junctionLabel(t, false, journey?.reviewed ? journey.endJunction : undefined),
    passageLabel(t, info.status),
    (journey?.blocked || info.status === 'WITHHELD') && t('Directions withheld','Indicações omitidas'),
    info.uncertainty != null && t('Position uncertainty','Incerteza da posição')+' ±'+info.uncertainty+' m'
  ].filter(Boolean).join(' · ')}</small>
}

function IntendedRock({ctx,id,sector}:{ctx:Context;id:string;sector?:string|null}){
  const {data}=useRead<Item>(ctx,/^[0-9a-f-]{36}$/.test(id)?'/v1/explorer/detail?'+new URLSearchParams({id}):null)
  const rock=data&&data.id===id&&sector&&data.parentId===sector&&['BOULDER','CLIFF'].includes(data.kind)&&
    data.lifecycle!=='ARCHIVED'&&data.view?.record?.visibility==='PUBLIC'?data:null
  return <li>{ctx.t('Intended destination beyond gap','Destino previsto após a interrupção')} · {rock?.name||ctx.t('Unavailable','Indisponível')}</li>
}

type OwnerApproach = Parameters<typeof approachDerived>[0] & Parameters<typeof shownPreferred>[0]
const derived = (record: AccessRecord) => approachDerived(record as unknown as OwnerApproach)
function modeLabel(t: Translate, mode: ApproachMode) {
  switch (mode) {
    case 'mapped': return t('Mapped approach','Aproximação no mapa')
    case 'fragment': return reference(t)
    case 'partial': return t('Incomplete or estimated path','Trilho incompleto ou estimado')
    case 'written': return t('Guide description','Descrição do guia')
    case 'unknown': return t('Access unknown · Do not use for navigation','Acesso desconhecido · Não usar para navegação')
    case 'unverified': return t('Unverified for navigation','Não verificado para navegação')
    case 'unmapped': return t('No mapped path','Sem trilho no mapa')
  }
}
function measure(record: AccessRecord, item: Item) {
  const route = item.kind === 'APPROACH' && item.geometry?.type !== 'LineString' ? undefined : item.view?.walks?.[record.id]
  const parking = item.kind === 'PARKING' ? item.view?.record as AccessRecord | undefined :
    linkedParking(record, item.view?.access ?? [])
  const journey = item.kind === 'APPROACH' ? item.details.journey : undefined
  // Explicit connection limits are independent of estimated routing legs.
  const mode: ApproachMode = fragment(record, journey) ? 'fragment' : approachMode(record, route, parking, journey)
  if (mode !== 'mapped') return { mode, preferred: false, metres: record.sourceAccess?.metres ?? null,
    seconds: record.sourceAccess?.minutes ? record.sourceAccess.minutes * 60 : null }
  const owner = record as unknown as OwnerApproach, facts = derived({ ...record, ...(owner.characteristics ? {} : { characteristics: [] }) } as AccessRecord)
  const stated = record.sourceAccess?.minutes
  return { mode, preferred: shownPreferred(owner), metres: facts.distanceMetres ?? record.sourceAccess?.metres ?? null, seconds: credibleSeconds(facts.walk?.seconds, facts.distanceMetres) ?? (stated ? stated * 60 : null) }
}
const distance = (ctx: Context, metres: number) => {
  const { value, unit } = shownMetres(metres)
  return value.toLocaleString(ctx.lang) + ' ' + unit
}
const minutes = (t: Translate, seconds: number) => t('about ','cerca de ') + Math.max(1, Math.round(seconds / 60)) + ' min'

const reference=(t:Translate)=>t('Reference only · Do not use for navigation','Apenas para consulta · Não usar para navegação')

function parkingWarning(t:Translate,record?:AccessRecord){
  const status=parkingRestriction(record)
  if(!status)return
  const message=sectionStatus(t,status)
  return message+' · '+t('Reference only · Do not start a walk here','Apenas para consulta · Não iniciar a caminhada aqui')
}

function recordBlocked(record?:AccessRecord){
  const rules=record?.information?.accessRules
  return !!parkingRestriction(record)||rules?.some(stopsNavigation)||!!record?.spatial?.evidenceIds?.some(tag=>tag==='access:CLOSED'||tag==='access:WITHHELD')
}

// A named association may outlive or sit outside the saved detail set.
// Availability affects only the link, never the owner's walking or access evidence.
function relatedDetail(ctx:Context,entry:Place){
  const disabled=ctx.hasSavedDetail?.(entry.id,entry.kind)===false
  const note=disabled?ctx.t('Details unavailable offline','Detalhes indisponíveis sem ligação'):undefined
  const open=()=>{if(ctx.hasSavedDetail?.(entry.id,entry.kind)!==false)ctx.navigate('explore',{selected:entry.id})}
  return {disabled,note,open}
}

function WalkRow({ ctx, walk, blocked }: { ctx: Context; walk: Walk; blocked:boolean }) {
  const { t } = ctx
  const link=relatedDetail(ctx,walk.record)
  const text = accessText(walk.record.description)
  const summary = text.notes[0] || text.description
  const facts = [walk.seconds != null && minutes(t, walk.seconds), walk.metres != null && distance(ctx, walk.metres)].filter(Boolean).join(' · ')
  return <button type="button" className="rx-row rx-walk-row" disabled={link.disabled} onClick={link.open}>
    <ObjectIcon kind="APPROACH" context="type"/>
    <span className="rx-entry">
      <strong><Name entry={walk.record} t={t} />{!blocked && walk.preferred && <Tag color="green">{t('Preferred','Preferida')}</Tag>}</strong>
      {link.note && <small>{link.note}</small>}
      <small className="rx-access-mode">{blocked ? reference(t) : modeLabel(t, walk.mode)}</small>
      <GapNotice record={walk.record} t={t}/>
      {!blocked && facts && <small>{walk.mode !== 'mapped' && t('Guide estimate · ','Estimativa do guia · ')}{facts}</small>}
      {!blocked && text.notices.map((notice, i) => <small key={i}><strong>{t('Restrictions','Restrições')}</strong>{notice}</small>)}
      {!blocked && (walk.mode === 'mapped' || walk.mode === 'written') && summary && <small className="rx-clamp">{summary}</small>}
    </span>
    {!link.disabled && <ChevronRight className="rx-next" aria-hidden size={16} />}
  </button>
}
function Walks({ctx,walks,blocked}:{ctx:Context;walks:Walk[];blocked:boolean}){
  const rows=orderWalks(walks.map(w=>blocked||recordBlocked(w.record)
    ? {...w,preferred:false,metres:null,seconds:null} : w))
  return <ul>{rows.map(walk=><li key={walk.record.id}>
    <WalkRow ctx={ctx} walk={walk} blocked={blocked||recordBlocked(walk.record)}/>
  </li>)}</ul>
}

const detailUrl=(id?:string)=>id ? '/v1/explorer/detail?'+new URLSearchParams({id}) : null

// A partial save can retain an inherited rule without the area detail.
// Conflicting generations of the same selection need a fresh read.
function selectedPassages(place:Item,area:Item|undefined,places:Item[]){
  const aid=place.kind==='AREA'?place.id:place.parentId
  if(!aid)return
  const snapshots=places.flatMap(p=>p.details.accessNotices??[])
  return projectPassages(aid,place.id,place.description,
    [...(area?.id===aid?rules(area):[]),...snapshots.flatMap(n=>n.placeId===aid&&n.rule?[n.rule]:[])],sha256Hex)
}

// A wide page and a shared car park can link to sectors with different
// rules. Check each displayed destination independently in the current grant.
function useDestination(ctx:Context,id?:string,area?:Item){
  const read=useRead<Item>(ctx,detailUrl(id))
  const sector=id&&publicPlace(read.data,id,'SECTOR')?read.data:undefined
  const aid=sector?.parentId??undefined
  const parent=useRead<Item>(ctx,detailUrl(area?undefined:aid))
  const owner=area??parent.data
  const verified=aid&&publicPlace(owner,aid,'AREA')?owner:undefined
  const complete=!!sector&&(!area&&!aid||!!verified)
  const places=[...(sector?[sector]:[]),...(verified?[verified]:[])]
  return {loading:read.loading||parent.loading,blocked:!!id&&accessDecision(places,complete).blocked,
    sector,verified}
}

const noParkingLink=(t:Translate)=>t('No car park linked to this approach','Sem estacionamento associado a esta aproximação')
const missingParking=(t:Translate)=>t('Linked parking details unavailable','Dados do estacionamento associado indisponíveis')

function Section({ ctx, section, scope }: { ctx: Context; section: AccessSection; scope:Scoped['scope'] }) {
  const { t } = ctx
  const placeLink=section.place && relatedDetail(ctx,section.place)
  const destination=useDestination(ctx,scope.blocked?undefined:section.place?.id,scope.places.find(p=>p.kind==='AREA'))
  const blocked=scope.blocked||destination.blocked||(!section.place&&['REGION','AREA'].includes(scope.places[0]!.kind))
  return <div className="rx-access">
    {destination.loading&&<small role="status">{t('Checking access notices…','A verificar avisos de acesso…')}</small>}
    {section.place && placeLink && <h4><button type="button" disabled={placeLink.disabled} onClick={placeLink.open}>
      {section.place.name}{placeLink.note && <small> · {placeLink.note}</small>}</button></h4>}
    {section.parkings.map(({ parking, walks }) => {
      const link=relatedDetail(ctx,parking)
      const warning=parkingWarning(t,parking)
      return <div key={parking.id} className="rx-group rx-parking">
        <button type="button" className="rx-row" disabled={link.disabled} onClick={link.open}>
          <span className="rx-icon" aria-hidden><ObjectIcon kind="PARKING"/></span>
          <span className="rx-entry"><strong><Name entry={parking} t={t} /></strong>
            <small>{t('Parking','Estacionamento')}{(blocked||recordBlocked(parking))&&' · '+(warning??reference(t))}
              {!walks.length && !warning && <> · {t('no linked approach from here','sem aproximação associada a partir daqui')}</>}</small>
            {link.note && <small>{link.note}</small>}</span>
          {!link.disabled && <ChevronRight className="rx-next" aria-hidden size={16} />}
        </button>
        {!!walks.length && <Walks ctx={ctx} walks={walks} blocked={blocked||recordBlocked(parking)} />}
      </div>
    })}
    {!!section.unlinked.length && <div className="rx-group rx-parking">
      <p className="rx-unknown">
        {!section.parkings.length && !section.unavailable.length && (section.place ?? scope.places[0])?.kind==='SECTOR' &&
          <>{t('No parking listed for this sector','Sem estacionamento indicado para este setor')}<br/></>}
        {section.unlinked.length===1 ? noParkingLink(t) :
          t('Approaches without a linked car park','Aproximações sem estacionamento associado')}
      </p>
      <Walks ctx={ctx} walks={section.unlinked} blocked={blocked} />
    </div>}
    {!!section.unavailable.length && <div className="rx-group rx-parking">
      <p className="rx-unknown">{missingParking(t)}</p>
      <Walks ctx={ctx} walks={section.unavailable} blocked={blocked} />
    </div>}
  </div>
}

// The owner's authorized detail supplies the breadcrumb. Never use a search
// result or a stale response from a different read scope for walking advice.
export function useAccessScope(ctx:Context,item:Item){
  const chain=item.view?.ancestors??[]
  const access=item.view?.record as AccessRecord|undefined
  const targets=item.details.accessPlaces??[]
  const shared=item.kind==='PARKING'&&targets.length>1
  const sid=chain.filter(p=>p.kind==='SECTOR').at(-1)?.id??
    (item.kind==='APPROACH'?access?.sectorId??targets[0]?.id:item.kind==='PARKING'&&!shared?targets[0]?.id:undefined)
  const url=detailUrl
  const ref=formationRef(item)
  const rockRead=useRead<Item>(ctx,url(ref?.id))
  const rock=ref&&publicPlace(rockRead.data,ref.id,ref.kind)&&rockRead.data.parentId===ref.sectorId
    ? rockRead.data : undefined
  const sectorRead=useRead<Item>(ctx,url(sid))
  const sector=item.kind==='SECTOR'?item:sid&&publicPlace(sectorRead.data,sid,'SECTOR')?sectorRead.data:undefined
  const aid=chain.filter(p=>p.kind==='AREA').at(-1)?.id??sector?.parentId??undefined
  const areaRead=useRead<Item>(ctx,url(aid))
  // A direct parent can supply its own notices even when a linked sector
  // is outside the saved scope. Indirect ancestry still needs the sector.
  const area=aid && publicPlace(areaRead.data,aid,'AREA') && (item.parentId===aid || sector?.parentId===aid)
    ? areaRead.data : undefined
  const places=[item]
  if(rock)places.push(rock)
  if(sector&&sector!==item)places.push(sector)
  if(area)places.push(area)
  const loading=rockRead.loading||sectorRead.loading||areaRead.loading
  const sectorMatchesArea=!sector||!aid||sector.parentId===aid
  const complete=!loading && (!ref||!!rock) && (!sid||!!sector) && (!aid||!!area) && sectorMatchesArea
  const failed=[rockRead,sectorRead,areaRead].filter(read=>read.failed)
  const decision=accessDecision(places,complete)
  const journey=item.details.journey
  const linked=item.kind==='APPROACH'&&(item.details.parkingStartBlocked===true||
    item.view?.access.some(e=>e.kind==='PARKING'&&recordBlocked(e)))
  const stale=['PARKING','APPROACH'].includes(item.kind)&&(!currentAccess(item)||!!item.details.obsolete||
    (!!access&&!currentAccess(access))||(item.kind==='APPROACH'&&!!access?.sectorId&&access.sectorId!==sid))
  const blocked=decision.blocked||stale||linked||!!parkingRestriction(access)||!!journey?.blocked||journey?.status==='CLOSED'||journey?.status==='WITHHELD'||
    !!access?.spatial?.evidenceIds?.some(tag=>tag==='access:CLOSED'||tag==='access:WITHHELD')
  // The area and one of its sectors can each have an independent selection.
  // Keep the full descriptions for disclosure, including on a partial save.
  const owner=item.kind==='AREA'?item:area
  const passages=new Map<string,NonNullable<ReturnType<typeof selectedPassages>>>()
  for(const place of [sector,owner]){
    if(!place)continue
    const selection=selectedPassages(place,owner,places)
    if(selection)passages.set(place.id,selection)
  }
  return {places,loading,complete,blocked,shared,parkingStatus:parkingRestriction(access),passages,scoped:decision.scoped,retry:failed.length?()=>failed.forEach(read=>read.retry()):undefined}
}

type Scoped={ctx:Context;item:Item;scope:ReturnType<typeof useAccessScope>}
const navigation=(place:Item)=>rules(place).find(r=>r.kind==='SITE_PRACTICE'&&r.id==='rockingest:directions')
function directions(place:Item,scope:Scoped['scope']){
  const nav=navigation(place)
  if(rules(place).some(r=>r.id==='rockingest:withheld'))return []
  return nav?[nav.text]:accessText(scope.passages.get(place.id)?.current??place.description).notes
}

function practiceLabel(t:Translate,r:Observation){
  if(r.id==='rockingest:withheld')return t('Directions withheld','Indicações suspensas')
  if(r.kind==='SITE_PRACTICE'&&r.sourceId&&r.evidenceIds?.length===2){
    const prefix='rockingest:environment:'+r.sourceId+':'
    if(r.id===prefix+'LOW_TIDE_ONLY')return t('Low tide only · Source report','Apenas na maré baixa · Segundo a fonte')
    if(r.id===prefix+'TIDE_DEPENDENT')return t('Tide dependent · Source report','Depende da maré · Segundo a fonte')
    if(r.id===prefix+'OTHER')return t('Environmental condition · Source report','Condição ambiental · Segundo a fonte')
  }
  return t('Site practice','Prática local')
}

function ruleLabel(t:Translate,r:Observation){
  const units={CLIMBERS_PER_PLACE:t('climbers per place','escaladores por local'),
    CLIMBERS_PER_SECTOR:t('climbers per sector','escaladores por setor'),
    PEOPLE_PER_GROUP:t('people per group','pessoas por grupo'),VEHICLES:t('vehicles','veículos')}
  return [r.kind==='CLOSURE'?t('Closure','Interdição'):r.kind==='PERMISSION'?t('Permission','Permissão'):
    r.kind==='CAPACITY_LIMIT'?t('Capacity','Lotação'):practiceLabel(t,r),
    r.mandatory===true?t('Mandatory','Obrigatório'):r.mandatory===false?t('Advisory','Recomendação'):null,
    r.capacity && r.capacity.maximum+' '+units[r.capacity.unit],
    r.recurrence && t('Every year (MM-DD)','Todos os anos (MM-DD)')+' '+r.recurrence.start+' – '+r.recurrence.end,
    accessDates(t,r)].filter(Boolean).join(' · ')
}

type LegacyNotice = NonNullable<Item['details']['accessNotices']>[number]

function GuideExcerpt({ctx,item,scope,notice,first}:Scoped & {notice:LegacyNotice;first:boolean}){
  const {t}=ctx
  // Shared parking has no single parent. Keep a linked sector's warning
  // visible only after checking that sector and its own area independently.
  const id=scope.shared&&!scope.blocked&&notice.placeKind==='SECTOR'&&
    item.details.accessPlaces?.some(place=>place.id===notice.placeId)?notice.placeId:undefined
  const check=useDestination(ctx,id)
  const text=<>{notice.text}{notice.unverified&&<Mark t={t}/>}</>
  if(id&&!check.loading&&!check.blocked&&check.sector){
    // Shared parking may retain a stale convenience excerpt. Recompute
    // only this destination's current notices once, preserving other links.
    const selection=selectedPassages(check.sector,check.verified,[item,check.sector])
    const current=selection?accessText(selection.current).notices:undefined
    if(!selection||!selection.conflict){
      if(current&&(!first||!current.length))return null
      return <Alert tone="warning" title={t('Restrictions','Restrições')}
        detail={current?current.map((line,i)=><p key={i}><strong>{notice.placeName}: </strong>{line}
          {marked(check.sector!,'description')&&<Mark t={t}/>}</p>):
          <p><strong>{notice.placeName}: </strong>{text}</p>}/>
    }
  }
  return <details className="rx-steps rx-excerpt">
    <summary>{notice.placeName} · {t('Guide excerpt','Excerto do guia')} · {reference(t)}</summary>
    <p className="rx-description">{text}</p>
  </details>
}

// A guide can predate today's notice. Never infer an issuer from its
// title or the notice text, even when two scopes share identical wording.
function noticeCredit(t:Translate,c:NoticeCitation|undefined){
  if(!c)
    return t('No verified notice source','Sem fonte verificada para o aviso')
  return [c,...(c.supporting??[])].map(({url,authority,reference,observed},i)=><span key={url}>
    {i>0&&<br/>}{t('Notice source','Fonte do aviso')} · {authority} · <a href={url} data-notice-evidence={c.evidenceSha256}
      target="_blank" rel="noopener noreferrer">{reference}</a> · {t('Consulted','Consulta')} <time dateTime={observed}>{observed}</time>
  </span>)
}

function observationLinks(links:ObservationLink[],offset=0){
  return links.map(({url,observed},i)=><span key={url}>
    {i>0&&' · '}<a href={url} target="_blank" rel="noopener noreferrer" title={url}>
      {new URL(url).hostname} {offset+i+1}</a> <time dateTime={observed}>{observed}</time>
  </span>)
}

export function Restrictions({ ctx, item, scope }: Scoped) {
  const { t } = ctx
  type Attribution={id:string;citation?:NoticeCitation|undefined;name:string;kind:string;guide?:string|undefined;unverified?:boolean|undefined}
  type Row={rule:Observation;owners:Attribution[];passage?:string}
  const general:Row[]=[], withheld:Row[]=[]
  function add(rule:Observation,owner:Attribution){
    const {id}=owner
    const target=passageTarget(rule,id)
    if(target){
      if(target===id){
        if(item.id===id)withheld.push({rule,owners:[owner],passage:t('Area description','Descrição da zona')})
        return
      }
      const sector=scope.places.find(p=>p.kind==='SECTOR'&&p.id===target&&p.parentId===id)
      const linked=item.details.accessPlaces?.find(p=>p.id===target)
      const child=item.view?.children.find(p=>p.id===target)
      if(item.id===id||sector||linked)
        withheld.push({rule,owners:[owner],passage:sector?.name??linked?.name??child?.name??target})
      return
    }
    if(rule.kind==='SITE_PRACTICE'&&rule.id==='rockingest:directions')return
    if(rule.kind==='SITE_PRACTICE'&&rule.id==='rockingest:withheld'){
      // Combine only identical withholding notices. Each scope keeps its own source and mark.
      const same=withheld.find(row=>!row.passage&&row.rule.text===rule.text&&row.rule.reason===rule.reason&&
        row.rule.mandatory===rule.mandatory&&row.rule.sourceDate===rule.sourceDate&&
        row.rule.observedAt===rule.observedAt&&row.rule.validFrom===rule.validFrom&&
        row.rule.validUntil===rule.validUntil&&row.rule.recurrence?.start===rule.recurrence?.start&&
        row.rule.recurrence?.end===rule.recurrence?.end)
      if(same)same.owners.push(owner)
      else withheld.push({rule,owners:[owner]})
    }else general.push({rule,owners:[owner]})
  }
  for(const place of scope.places){
    for(const rule of rules(place)){
      add(rule,{id:place.id,citation:place.details.noticeCitations?.find(c=>matchesNoticeCitation(c,place.id,rule)),
        name:place.name,kind:place.kind,guide:noticeCatalogue(rule.sourceId,place.view?.record?.sources),
        unverified:marked(place,'information','accessRules')})
    }
  }
  const extracted=accessText(item.description).notices
  const notices:NonNullable<Item['details']['accessNotices']> = item.details.accessNotices ??
    extracted.map(text => ({ placeId:item.id,placeName:item.name,text,unverified:!!marked(item,'description') }))
  // A legacy Access paragraph may appear twice, once in the original
  // description and once in a notice extracted by the owner. Its presence
  // in the latter list is not evidence that it is an authored rule.
  const historical:typeof notices=[]
  const other=notices.filter(n=>{
    const place=scope.places.find(p=>p.id===n.placeId)
    if(n.rule){
      // A loaded scope supersedes its snapshot, including removals and changed wording.
      if(!place)add(n.rule,{id:n.placeId,citation:n.citation&&matchesNoticeCitation(n.citation,n.placeId,n.rule)?n.citation:undefined,
        name:n.placeName,kind:n.placeKind??'PLACE',guide:n.guide,unverified:n.unverified})
      return false
    }
    // The exported convenience list has no paragraph indices. Rebuild
    // each selected record's notices only from its retained paragraphs.
    if(scope.passages.has(n.placeId))return false
    if(place&&rules(place).some(rule=>rule.text===n.text))return false
    if(scope.blocked||scope.shared){
      // Keep local journey status and independent warnings. A stale or
      // inherited excerpt can lack its source record on a partial save.
      if(n.placeId===item.id&&extracted.includes(n.text))return false
      if(n.placeId!==item.id||!['APPROACH','PARKING','PATH_SEGMENT'].includes(item.kind)){
        historical.push(n)
        return false
      }
    }
    return true
  })
  if(!scope.blocked&&!scope.shared)for(const selected of scope.places){
    const selection=scope.passages.get(selected.id)
    if(!selection)continue
    for(const text of accessText(selection.current).notices)
      other.push({placeId:selected.id,placeName:selected.name,text,unverified:!!marked(selected,'description')})
  }
  // The guide identifies the catalogue record. It may predate the notice.
  const catalogue=t('Catalogue reference','Referência do catálogo')
  const render=({rule,owners,passage}:Row,i:number)=>{
    const owner=owners.length===1?owners[0]:undefined
    const facts=owner&&!owner.citation?advisoryLinks(owner.id,rule,owner.guide):undefined
    return <p key={'rule'+i} style={{overflowWrap:'anywhere'}}>
    <strong>{owners.map((o,j)=><span key={j}>{j>0&&' / '}{label(t,o.kind)} · {o.name}
      {o.unverified&&<Mark t={t}/>}</span>)} · {passage?
        t('Selected guide passages withheld','Excertos do guia suspensos')+' · '+passage:ruleLabel(t,rule)}</strong><br/>
    {rule.text}{!facts&&rule.reason && rule.reason!==rule.text && ' · '+rule.reason}
    {facts?<><span style={{display:'block',fontSize:'0.875em'}}>
      {t('Notice sources','Fontes do aviso')} · {observationLinks(facts.links)}
    </span><small style={{display:'block'}}>{catalogue} · Rockingest ({facts.total})
      {!!facts.additional.length&&<> · {t('Additional sources','Outras fontes')} · {observationLinks(facts.additional,facts.links.length)}</>}
    </small></>:owners.map((o,j)=><span key={j} style={{display:'block'}}>
      {owners.length>1&&<>{label(t,o.kind)} · {o.name} · </>}
      <span style={{fontSize:'0.875em'}}>{noticeCredit(t,o.citation)}</span>
      {o.guide&&<small style={{display:'block'}}>{catalogue} · {o.guide}</small>}
    </span>)}</p>
  }
  return <>
    {!scope.complete&&<div className="rx-scope-status" role="status">
      {scope.loading?t('Checking access notices…','A verificar avisos de acesso…'):
        t('Some access notices could not be checked.','Não foi possível verificar todos os avisos de acesso.')}
      {!scope.loading&&scope.retry&&<Button onClick={scope.retry}>{t('Retry access check','Verificar acesso novamente')}</Button>}
    </div>}
    {!!(general.length||other.length)&&<Alert tone="warning" title={t('Restrictions','Restrições')} detail={<>
      {general.map(render)}
      {other.map((notice, i) => <p key={i}>{notice.placeId !== item.id && <strong>{notice.placeName}: </strong>}{notice.placeId === item.id && !notice.rule ? journeyNotice(item, notice.text, t) : notice.text}{notice.unverified && <Mark t={t} />}</p>)}
    </>} />}
    {!!withheld.length&&<Alert tone="warning" title={t('Navigation notice','Aviso de orientação')} detail={withheld.map(render)}/>}
    {[...scope.passages.values()].some(p=>p.conflict)&&<Alert tone="warning" title={t('Guide passage conflict','Conflito nos excertos do guia')}
      detail={t('The saved selection no longer matches. The affected guide text is for reference only.',
        'A seleção guardada já não corresponde ao texto. Texto afetado apenas para consulta.')}/>}
    {!scope.loading&&historical.map((notice,i)=><GuideExcerpt key={JSON.stringify([item.id,notice.placeId,notice.text,i])}
      ctx={ctx} item={item} scope={scope} notice={notice} first={historical.findIndex(n=>n.placeId===notice.placeId)===i}/>)}
  </>
}

function placesOf(item: Item): Place[] {
  return [...item.view?.children ?? [], ...ancestors(item), item, ...item.details.accessPlaces ?? []]
}

function locationNote(item:Item){
  const hint=item.details.climb?.locationHint
  if(!hint?.description)return
  const ids=hint.evidenceIds??[],sources=item.view?.record?.sources??[]
  const [prefix,type,version,role,sourceId,subjectId,request,...extra]=(ids[2]??'').split(':')
  const source=sources.find(s=>s.sourceId===sourceId&&s.subjectId===subjectId)
  const bound=source&&!hint.inheritedFrom&&ids.length===3&&ids.slice(0,2).every(id=>/^[a-f0-9]{64}$/.test(id))&&
    prefix==='rockingest'&&type==='hint'&&version==='v1'&&!extra.length&&
    [sourceId,subjectId,request].every(id=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))
  const origin=item.view?.ancestors.find(a=>a.id===hint.inheritedFrom?.id&&a.kind===hint.inheritedFrom.kind)
  const attribution=bound?source:sources.length===1?sources[0]:undefined
  return {text:hint.description,role:bound?role:undefined,guide:attribution?.guide??attribution?.title,origin}
}

export function FacilityReferences({ctx,item}:Pick<Scoped,'ctx'|'item'>){
  const {t}=ctx
  const refs=item.details.facilityReferences
  if(!refs?.length)return null
  return <section className="rx-there">
    <h3>{reference(t)}<small> · {t('Shared parking','Estacionamento partilhado')}</small></h3>
    {refs.map(ref=>{
      const link=relatedDetail(ctx,ref)
      return <div key={ref.id} className="rx-access rx-group rx-parking">
        <Row entry={ref} ctx={ctx} disabled={link.disabled} note={link.note} onChoose={link.open} />
        <p>{t('Facility reference','Referência ao estacionamento')} · {ref.guide}</p>
        <p><strong>{t('Visiting status unknown · Rockingest','Condições de visita desconhecidas · Rockingest')}</strong><br/>{ref.visiting.text}</p>
        <p>{t('This association gives no walking directions or access permission.',
          'Esta associação não indica um percurso nem autorização de acesso.')}</p>
        <details><summary>{t('Historical record','Registo histórico')}{ref.history.guide&&' · '+ref.history.guide}</summary>
          <p>{ref.history.text}</p></details>
      </div>
    })}
  </section>
}

export function SourceLocation({ctx:{t},item}:Pick<Scoped,'ctx'|'item'>){
  const note=locationNote(item)
  if(!note||note.role==='VERIFIED_NAVIGATION')return null
  const title=note.role==='HISTORICAL_APPROACH'?t('Historical approach observation','Observação histórica de acesso'):
    note.role==='APPROXIMATE_LOCATION'?t('Approximate location reference','Referência de localização aproximada'):
    t('Source location note','Nota de localização da fonte')
  return <section className="rx-there">
    <strong>{title}{note.origin&&' · '+note.origin.name}</strong>
    <p>{note.text}{marked(item,'climb','locationHint')&&<Mark t={t}/>}</p>
    <small>{t('Not verified for navigation','Sem confirmação para navegação')}{note.guide&&' · '+note.guide}</small>
  </section>
}

/** How a climber reaches a place: where to park first, because that decides which walks are open to them. */
export function GettingThere({ ctx, item, scope }: Scoped) {
  const { t } = ctx
  const [limit, setLimit] = useState(6)
  if (!item.view || ['PARKING','APPROACH','PATH_SEGMENT','CLIMBING_FACILITY','SEARCH_AREA'].includes(item.kind)) return null
  const places = placesOf(item), names = new Map(places.map(p => [p.id, p.name]))
  const destination=['BOULDER','CLIFF'].includes(item.kind)?item.id:formationRef(item)?.id
  const entries = (item.view.access as AccessRecord[]).filter(e=>{
    const targets=fragment(e)?.targets
    if(!targets?.length||['AREA','REGION','SECTOR'].includes(item.kind))return true
    return !!destination&&targets.includes(destination)
  }).map(e => {
    const sectorName = e.sectorId ? names.get(e.sectorId) : undefined
    return { ...e, ...(sectorName ? { sectorName } : {}) }
  })
  const wide = ['REGION','AREA'].includes(item.kind)
  const sector = item.kind === 'SECTOR' ? undefined : ancestors(item).filter(p => p.kind === 'SECTOR').at(-1)
  const sections = accessSections(entries, places, wide, record => measure(record, item), item.kind === 'SECTOR' ? item.id : sector?.id)
  const note=locationNote(item)
  const climb=item.details.climb
  const allowed=!scope.blocked&&walkingAllowed(scope.places)
  const verified=note?.role==='VERIFIED_NAVIGATION'&&allowed&&!marked(item,'climb','locationHint')&&
    scope.places.some(p=>p.kind==='AREA')&&scope.places.some(p=>p.kind==='SECTOR'&&p.id===climb?.sectorId)&&
    (climb?.rockId?!!formationRef(item):item.parentId===climb?.sectorId)
  const local=scope.blocked||(!allowed&&navigation(item))?[]:directions(item,scope)
  const inherited=!sections.length&&!local.length&&!verified&&allowed&&!scope.passages.has(item.id)
    ? scope.places.slice(1).find(p=>['SECTOR','AREA'].includes(p.kind)&&
      (scope.passages.has(p.id)||directions(p,scope).length)) : undefined
  const notes=inherited?directions(inherited,scope):local
  const source=inherited??item
  if (!sections.length && !notes.length && !verified && !scope.scoped && (wide || !(sector || item.kind === 'SECTOR'))) return null
  return <section className="rx-there">
    {scope.scoped&&<p><strong>{t('Local statement only','Indicação apenas local')} · {scope.scoped.name}</strong><br/>
      {navigation(scope.scoped)?.text}{marked(scope.scoped,'information','accessRules')&&<Mark t={t}/>}</p>}
    <h3>{scope.blocked ? reference(t) : t('Getting there','Como chegar')}{sector && !!sections.length && <small> · {sector.name}</small>}</h3>
    {verified&&<><strong>{t('Verified navigation','Indicações verificadas')}{note.guide&&' · '+note.guide}</strong><p>{note.text}</p></>}
    {!!notes.length && <strong>{inherited
      ? (inherited.kind==='SECTOR'?t('Written directions for sector','Indicações escritas para o setor'):t('Written directions for area','Indicações escritas para a zona'))+' · '+inherited.name
      : t('Written directions','Indicações escritas')}</strong>}
    {notes.map((note, i) => <p key={i}>{note}{(navigation(source)?marked(source,'information','accessRules'):marked(source, 'description')) && <Mark t={t} />}</p>)}
    {sections.slice(0, limit).map(section => <Section key={section.place?.id ?? 'other'} ctx={ctx} section={section} scope={scope} />)}
    {sections.length > limit && <Button fullWidth onClick={() => setLimit(n => n + 12)}>{t('Show more','Mostrar mais')}</Button>}
    {!sections.length && !notes.length && !verified && (scope.loading
      ? <p role="status">{t('Checking directions…','A verificar indicações…')}</p>
      : <p className="rx-dim">{t('No verified directions to display','Sem indicações verificadas para apresentar')}</p>)}
  </section>
}

/** Geographic associations do not establish a walk or permission to access a sector. */
function ParkingDestination({ctx,place,walks,scope}:{
  ctx:Context;place:Place;walks:Walk[];scope:Scoped['scope']
}){
  const {t}=ctx
  // An old single-sector breadcrumb may describe a different access scope.
  const checked=scope.places.some(p=>p.kind==='SECTOR'&&p.id===place.id)
  const link=relatedDetail(ctx,place)
  const check=useDestination(ctx,walks.length&&(scope.shared||(!scope.loading&&!checked))?place.id:undefined)
  return <div className="rx-group rx-parking">
    <Row entry={place} ctx={ctx} disabled={link.disabled} note={link.note} onChoose={link.open} />
    {!walks.length ? <p className="rx-unknown">{t('No approach recorded from here','Sem aproximação registada a partir daqui')}</p>
      : check.loading||scope.loading ? <p role="status">{t('Checking directions…','A verificar indicações…')}</p>
      : scope.parkingStatus==='UNKNOWN' ? <p className="rx-unknown">{modeLabel(t,'unknown')}</p>
      : scope.blocked||check.blocked ? <p className="rx-unknown">{t('Directions withheld','Indicações omitidas')}</p>
      : <Walks ctx={ctx} walks={walks} blocked={false}/>}
  </div>
}

export function FromParking({ctx,item,scope}:Scoped){
  const {t}=ctx
  const entries=item.view?.access??[]
  const places=item.details.accessPlaces??[]
  const [limit,setLimit]=useState(6)
  const warning=parkingWarning(t,item.view?.record as AccessRecord|undefined)
  if(item.details.arrivalEvidence)return <section className="rx-there">
    <strong>{t('Area parking · no confirmed climbing destination','Estacionamento na zona · sem destino de escalada confirmado')}</strong>
    <p>{warning??reference(t)}</p>
  </section>
  if(!places.length)return warning?<p>{warning}</p>:null
  return <section className="rx-there"><h3>{t('Related climbing','Locais de escalada relacionados')}</h3>
    {warning&&<p>{warning}</p>}
    {places.slice(0,limit).map(place=><ParkingDestination key={place.id} ctx={ctx} place={place} scope={scope}
      walks={parkingWalks(entries,item.id,place.id).map(w=>({record:{...w,sectorName:place.name},...measure(w,item)}))}/>)}
    {places.length>limit&&<Button fullWidth onClick={()=>setLimit(n=>n+6)}>{t('Show more','Mostrar mais')}</Button>}
  </section>
}

// Legacy prose is indivisible. Keep it intact behind an explicit disclosure
// instead of trying to decide which sentences still describe a usable route.
export function GuideDescription({ctx:{t},item,scope,description}:Scoped & {description:string}){
  if(scope.loading)return null
  const historical=item.kind==='PATH_SEGMENT'||scope.blocked||scope.shared
  const selection=scope.passages.get(item.id)
  // What a climb or a rock says about itself is not a way in: it reads directly, also where directions are withheld
  // (user, 2027-01-01). Only text that carries an "Access:" paragraph, and the text of places, walks and parking, stays
  // behind the reference-only fold.
  const written=accessText(item.description)
  const direct=!selection&&(isClimb(item.kind)||item.kind==='BOULDER'||item.kind==='CLIFF')&&!written.notes.length&&!written.notices.length
  if((historical||selection)&&item.description&&!direct){
    const current=selection?.current??item.description
    const separate=scope.blocked&&item.kind==='PARKING'?'':historical?separateDescription(current):accessText(current).description
    return <>
      {separate&&<p className="rx-description">{separate}{marked(item,'description')&&<Mark t={t}/>}</p>}
      <details key={JSON.stringify([item.id,item.description,selection?.current])} className="rx-steps rx-reference">
        <summary>{t('Guide text','Texto do guia')} · {reference(t)}</summary>
        <p className="rx-description">{item.description}{marked(item,'description')&&<Mark t={t}/>}</p>
      </details>
    </>
  }
  if(!description||item.kind==='APPROACH')return null
  return <p className="rx-description">{description}{marked(item,'description')&&<Mark t={t}/>}</p>
}

const words: Record<string, [[string, string], [string, string], [string, string]]> = {
  APPROACH_STEEPNESS: [['Steep','Íngreme'], ['Moderate','Moderado'], ['Gentle','Suave']],
  APPROACH_SAFETY: [['High','Elevada'], ['Moderate','Moderada'], ['Low','Baixa']]
}
export const approachKeys = ['APPROACH_DISTANCE', 'APPROACH_STEEPNESS', 'APPROACH_SAFETY']

/** A walk's own page: where it starts, where it leads, and what it asks of you. */
export function ApproachFacts({ ctx, item, scope }: Scoped) {
  const { t } = ctx
  const record = item.view?.record as unknown as AccessRecord | undefined
  const measured = record && measure(record, item)
  // The owner's single UNVERIFIED leg withholds turns for the whole trace.
  // It says nothing about how the published geometry was obtained.
  const journey = item.details.journey
  const limits = fragment(record, journey)
  const referenceOnly = (journey?.reviewed && !journey.navigation) || (record && fragment(record))
  const summary = referenceOnly && measured?.mode === 'partial' ? { ...measured, mode: 'unverified' as const } : measured
  const route = item.view?.walks?.[item.id]
  const mode = summary?.mode ?? (limits ? 'fragment' : item.description?.trim() ? 'written' : 'unmapped')
  const mapped = mode === 'mapped'
  const walk = mapped && record && derived(record).walk, time = summary?.seconds
  const metres = mapped ? item.details.distanceMetres ?? summary?.metres : summary?.metres
  const { notes, description } = accessText(item.description)
  const rated = (key: string) => {
    const stars = item.details.characteristics?.find(c => c.key === key)?.value.stars
    const pair = stars && words[key]?.[stars - 1]
    return pair ? t(...pair) : undefined
  }
  const climb = walk && [walk.ascentMetres != null && Math.round(walk.ascentMetres) + ' m ' + t('up','a subir'),
    walk.descentMetres != null && Math.round(walk.descentMetres) + ' m ' + t('down','a descer')].filter(Boolean).join(' · ')
  const facts = [
    [mapped ? t('Walking time','Tempo a pé') : t('Guide time','Tempo no guia'), time ? minutes(t, time) : undefined],
    [mapped ? t('Distance','Distância') : t('Guide distance','Distância no guia'), metres ? distance(ctx, metres) : undefined],
    [t('Climb','Desnível'), climb || undefined],
    [t('Steepest part','Parte mais inclinada'), mapped ? rated('APPROACH_STEEPNESS') : undefined],
    [t('Exposure beside the path','Exposição junto ao trilho'), mapped ? rated('APPROACH_SAFETY') : undefined]
  ].filter(([, value]) => value)
  const parking = record && linkedParking(record, item.view?.access ?? [])
  const sector = item.details.accessPlaces?.find(e => e.kind === 'SECTOR' && e.id === record?.sectorId)
  return <>
    <section className="rx-there">
      <h3>{scope.blocked?reference(t):modeLabel(t, mode)}</h3>
      <GapNotice record={record} journey={item.details.journey} t={t}/>
      {record && !!limits?.targets.length && <ul>{limits.targets.slice(0,32).map(id=>
        <IntendedRock key={id} ctx={ctx} sector={record.sectorId} id={id}/>)}</ul>}
      {record && <WalkSections key={item.id} ctx={ctx} item={item} record={record} />}
      {mode === 'partial' && route?.legs.some(l => l.instruction === 'UNVERIFIED') &&
        <small>{t('Part of this path could not be verified.','Não foi possível confirmar parte deste trilho.')}</small>}
      {!scope.blocked && mode === 'written' && <small>{t('No mapped path or turn-by-turn directions.','Sem trilho no mapa nem indicações passo a passo.')}</small>}
      {!scope.blocked && description && <p className="rx-description">{description}{marked(item,'description') && <Mark t={t} />}</p>}
      {!scope.blocked && notes.map((note, i) => <p key={i}>{note}{marked(item, 'description') && <Mark t={t} />}</p>)}
      {(parking || sector || record?.kind==='APPROACH') && <ul className="rx-group">
        <li>{parking ? <End ctx={ctx} title={t('Parking','Estacionamento')} entry={parking} />
          : <p className="rx-unknown">{record?.parkingId ? missingParking(t) : noParkingLink(t)}</p>}</li>
        {sector && <li><End ctx={ctx} title={t('Sector','Setor')} entry={sector} /></li>}
      </ul>}
    </section>
    {!scope.blocked && !!facts.length && <dl className="rx-group">{facts.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>}
    {!scope.blocked && mapped && route && <Directions ctx={ctx} legs={route.legs} />}
  </>
}
function End({ ctx, title, entry }: { ctx: Context; title: string; entry: Place }) {
  const link=relatedDetail(ctx,entry)
  return <button type="button" className="rx-row" disabled={link.disabled} onClick={link.open}>
    <span className="rx-icon" aria-hidden><ObjectIcon kind={entry.kind}/></span>
    <span className="rx-entry"><small>{parkingWarning(ctx.t,entry)??title}</small><strong><Name entry={entry} t={ctx.t} /></strong>{link.note && <small>{link.note}</small>}</span>
    {!link.disabled && <ChevronRight className="rx-next" aria-hidden size={16} />}
  </button>
}

export function Directions({ ctx, legs }: { ctx: Context; legs: Leg[] }) {
  const { t } = ctx, steps = readableLegs(legs)
  if (!steps.length) return null
  return <details className="rx-steps"><summary>{t('Turn-by-turn directions','Indicações passo a passo')} <small>{steps.length}</small></summary>
    <ol className="rx-walk">{steps.map((leg, i) => <li key={i}>{label(t, leg.instruction)} · {distance(ctx, leg.metres)}{leg.basis && ' · OpenStreetMap'}</li>)}</ol>
  </details>
}
