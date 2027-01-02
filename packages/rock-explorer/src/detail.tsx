import { useLayoutEffect } from 'react'
import { browseFrame } from './cartography'
import {Disciplines} from './disciplines'
import {RopedSymbol} from '@topomare/rockexplorer/RopedSymbol'
import {DisciplineIcon} from '@topomare/rockexplorer/DisciplineIcon'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { browsePath } from './visibility'
import { ActionMenu, Alert, Button } from '@topomare/ui'
import { BookOpen, BookPlus, BookmarkPlus, Camera, CircleCheck, CircleSlash, Ellipsis, Footprints, MapPinned, Move, Pencil, PenTool, Plus, Route as PathIcon, Spline, Mountain } from 'lucide-react'
import { contextualActions, type ToolAction } from './actions'
import type { Context } from '@rock/contract'
import { grade, lineAccuracy, isClimb, label, marked, unlocated, useRead, type Entry, type Item, type PageData, type Observation, type Translate } from './records'
import { SectorGuide } from './SectorGuide'
import { readSector, type GuideActions } from './guide'
import { guidePlace } from './album'
import { Gallery, PlaceMaps } from './gallery'
import { accessText } from '@topomare/rockexplorer/climbing/access-text'
import { FacilityReferences } from './getting-there'
import { GuideDescription, ApproachFacts, approachKeys, FromParking, GettingThere, SourceLocation, Restrictions, useAccessScope } from './getting-there'
import { Crumbs, GuideName, Mark, RouteFacts } from './entries'
import { orderedPitches, pitchCount, pitchTitle, styleChoices } from './pitches'
import { usePitchDirectory, matchingPitch } from './use-pitch-directory'
import { Here } from './here'
import { asksForClimbs, filters } from './filters'

const safe = (url?: string) => url && /^https?:\/\//i.test(url) ? url : undefined
const metres = (n?: number) => n != null ? n + ' m' : undefined

function readingOrigin(t:Translate,row:Observation){
  switch(row.kind){
    case 'TABLE':return t('Table','Tabela')
    case 'SCHEMATIC':return t('Schematic','Esquema')
    case 'PHOTO_CAPTION':return t('Photo caption','Legenda da fotografia')
    case 'HIGHLIGHT':return t('Highlight','Destaque')
  }
}

function Facts({ ctx, item }: { ctx: Context; item: Item }) {
  const { t } = ctx
  const d = item.details, r = d.roped, gym = d.facility
  const isRoped = item.kind === 'ROUTE' || item.kind === 'PITCH'
  const problemReadings = item.kind === 'PROBLEM' && !!d.information?.gradeReadings?.length
  const unknownGrade = !d.routeContext?.noUnconditionalGrade && (isRoped || problemReadings) && (!grade(item) || d.gradeDerived)
  const choices=d.routeContext?.discipline==='DWS'?[]:styleChoices(item)
  const source = d.gradeConversion?.source
  const activities = gym && [gym.bouldering && label(t,'BOULDERING'), gym.lead && t('Lead','À frente'),
    gym.topRope && 'Top rope', gym.autoBelay && t('Auto belay','Autoassegurador')].filter(Boolean).join(', ')
  const facts: [string, React.ReactNode, string?, string?][] = [
    [t('Canonical grade','Grau confirmado'), unknownGrade ? t('Unknown','Desconhecido') : undefined],
    [t('Derived from pitches','Calculado a partir dos largos'), d.gradeDerived ? grade(item) : undefined],
    [d.routeContext?.noUnconditionalGrade?t('Original grade · conditions apply','Grau original · sujeito a condições'):t('Source grade','Grau na fonte'), source && <>{source.system !== 'UNSPECIFIED' ? source.system + ' ' : ''}{source.value}
      {d.gradeConversion?.status === 'UNRESOLVED' && <> · {t('Unconfirmed equivalent','Equivalência por confirmar')}</>}
      {d.gradeConversion?.status === 'CONVERTED' && <> · {t('Approximate conversion','Conversão aproximada')}</>}</>, 'grade'],
    [choices.length?t('Source alternatives','Alternativas da fonte'):t('Protection','Proteção'),
      choices.length ? <>{choices.map(row=>row.text).join(t(' or ',' ou '))}{marked(item,'information','classifications') && <Mark t={t}/>}</> : d.protectionStyle && <><RopedSymbol protectionStyle={d.protectionStyle}/>{label(t,d.protectionStyle)}</>, 'roped','protectionStyle'],
    [t('Length','Comprimento'), metres(d.lengthMetres ?? r?.lengthMetres), 'roped','lengthMetres'],
    [t('Height','Altura'), metres(d.cliff?.heightMetres),'cliff','heightMetres'],
    [t('Pitches','Largos'), pitchCount(d)],
    [t('Bolts','Plaquetes'), r?.boltCount,'roped','boltCount'],
    [t('Quickdraws','Expressos'), r?.quickdrawCount,'roped','quickdrawCount'],
    [t('Rope','Corda'), metres(r?.ropeLengthMetres),'roped','ropeLengthMetres'],
    [t('Gear','Material'), r?.gearNotes,'roped','gearNotes'],
    [t('First ascent','Primeira ascensão'), r?.firstAscent,'roped','firstAscent'],
    [t('Commitment','Compromisso'), r?.seriousness,'roped','seriousness'],
    [t('Obligatory grade','Grau obrigatório'), r?.obligatoryGrade?.value,'roped','obligatoryGrade'],
    [t('Aid grade','Grau artificial'), r?.aidGrade,'roped','aidGrade'],
    [t('Start','Início'), d.route?.startDirections],
    [t('Notes','Notas'), d.cliff?.notes,'cliff','notes'],
    [t('Distance','Distância'), item.kind === 'APPROACH' ? undefined : metres(d.distanceMetres)],
    [t('Status','Estado'), gym && label(t,gym.status)],
    [t('Address','Morada'), gym?.address],
    [t('Opening hours','Horário'), gym?.openingHours],
    [t('Access','Acesso'), gym?.access && label(t,gym.access)],
    [t('Access notes','Notas de acesso'), gym?.accessNotes],
    [t('Climbing','Escalada'), activities && <>{gym?.bouldering && <DisciplineIcon discipline="BOULDERING"/>}{activities}</>],
    [t('Training boards','Painéis de treino'), gym?.boards.map(key => label(t,key)).join(', ')]
  ]
  for (const {key,value} of d.characteristics ?? []) {
    if (item.kind === 'APPROACH' && approachKeys.includes(key)) continue
    const description = [value.printed || value.rockTypeIds?.join(', '), metres(value.heightMetres ?? value.distanceMetres),
      value.stars != null ? value.stars + (value.outOf ? '/' + value.outOf : '') + ' ★' : null,
      value.observations?.map(v => v.text).join(' · ')].filter(Boolean).join(' · ')
    facts.push([label(t,key), description || t('Recorded','Registado'), 'characteristics', key])
  }
  const visible = facts.filter(([,value]) => value != null && value !== '')
  const info = {
    disciplines:t('Discipline source','Fonte da modalidade'),gradeApplications:t('Grade applicability','Aplicabilidade do grau'),
    equipment: t('Equipment','Equipamento'),
    descents: t('Descent','Descida'), history: t('History','História'), classifications: t('Style','Estilo'),
    gradeReadings: unknownGrade
      ? t('Source grades · unconfirmed','Graus na fonte · por confirmar') : t('Grades in sources','Graus nas fontes')
  }
  return <>
    {!!visible.length && <dl className="rx-group">{visible.map(([key,value,field,part],i) =>
      <div key={i}><dt>{key}</dt><dd>{value}{field && marked(item,field,part) && <Mark t={t} />}</dd></div>)}</dl>}
    {safe(gym?.website) && <a href={safe(gym?.website)} rel="noreferrer" target="_blank">{gym?.website}</a>}
    {d.route?.pitchSequenceComplete === false && d.route.statedPitchCount !== 1 && <Alert tone="warning" title={t('Incomplete pitch sequence','Sequência de largos incompleta')} />}
    {r?.equipmentObservations?.map((row,i) => <p key={i}>{row.observedAt.slice(0,10)} · {row.note}</p>)}
    {d.route?.descents?.map((descent,i) => <section key={i}><h3>{descent.name || t('Descent','Descida')}</h3>
      {descent.steps.map((step,k) => <p key={k}>{label(t,step.kind)} {metres(step.lengthMetres)} · {step.directions}</p>)}
    </section>)}
    {(Object.keys(info) as (keyof typeof info)[]).map(key => {
      const rows = d.information?.[key]?.filter(row=>key!=='classifications'||!choices.includes(row))
      return rows?.length ? <section key={key}><h3>{info[key]}{marked(item,'information',key) && <Mark t={t} />}</h3>
        {rows.map((row,i) => {
          const origin = key==='gradeReadings' && readingOrigin(t,row)
          const date = row.sourceDate || row.observedAt?.slice(0,10)
          return <p key={i}>{row.text} <small>{[origin,date].filter(Boolean).join(' · ')}</small></p>
        })}
      </section> : null
    })}
  </>
}

const toolIcons: Record<ToolAction['id'], typeof Pencil> = {
  edit: Pencil, boundary: Spline, child: Plus, reposition: Move, photograph: Camera, climb: Plus, photos: Camera,
  draw: PenTool, geometry: PathIcon, searched: Footprints, complete: CircleCheck, bust: CircleSlash, terrain: Mountain
}

// A saved catalogue relates pitches by physical parent. Online, a shared
// pitch may instead be reachable through the route's explicit sequence.
// Older catalogues can omit a child from both lists while still serving
// its exact detail. Only look up missing, readable children, two at a time.
async function readSequence(key:string,read:(url:string)=>Promise<PageData|Item>){
  const [ids,paths]:[string[],string[]]=JSON.parse(key)
  const missing=new Set(ids)
  const rows=new Map<string,Item>()
  const accept=(row:Item)=>{
    if(!missing.delete(row.id) || row.kind!=='PITCH' || row.lifecycle==='ARCHIVED' || row.details.routeHistory)return
    rows.set(row.id,row)
  }
  let revision:PageData['revision']
  for(const path of paths){
    const page=await readSector(path,async url=>{
      const result=await read(url)
      if(!('items' in result))throw Error('Expected pitch inventory')
      return result
    })
    if(revision!==undefined && revision!==page.revision)throw Error('Pitch inventory changed')
    revision=page.revision
    for(const row of page.items)accept(row)
    if(!missing.size)break
  }
  const queue=[...missing]
  async function next(){
    while(queue.length){
      const id=queue.shift()!
      try{
        const result=await read('/v1/explorer/detail?'+new URLSearchParams({id}))
        if('id' in result && result.id===id)accept(result)
      }catch(error){
        if(error instanceof Error && error.name==='AbortError')throw error
        // A pitch outside the saved scope has no accessible detail.
      }
    }
  }
  await Promise.all([next(),next()])
  return rows
}

function PitchSummary({pitch,ctx,own,loading}:{pitch:Entry;ctx:Context;own:Item|undefined;loading:boolean}) {
  const {t,navigate}=ctx
  const r=pitch.roped
  const readings=own?.details.information?.gradeReadings
  const context=own?.details.routeContext??pitch.routeContext
  const difficulty=context?.noUnconditionalGrade?undefined:pitch.grade || (own && !own.details.gradeDerived ? grade(own) : undefined)
  const sources=own?.view?.record?.sources??own?.provenance?.sources
  const choices=context?.discipline==='DWS'?[]:styleChoices(own)
  return <li>
    <Button flat onClick={()=>navigate('explore',{selected:pitch.id})}>{pitchTitle(own?.name===pitch.name ? own : pitch,own?.view?.record?.printedLabel??pitch.printedLabel) || label(t,'PITCH')}</Button>
    {marked(pitch,'name') && <Mark t={t}/>}
    {difficulty ? <> · {difficulty}</> : !context?.noUnconditionalGrade && !readings?.length && !loading &&
      <> · {own ? t('Grade unknown','Grau desconhecido') : t('Grade unavailable','Grau indisponível')}</>}
    <RouteFacts context={context} entry={own??pitch} t={t}/>
    {marked(pitch,'grade') && <Mark t={t}/>}
    {r?.lengthMetres != null && <> · {metres(r.lengthMetres)}{marked(pitch,'roped','lengthMetres') && <Mark t={t}/>}</>}
    {choices.length>0 ? <> · {choices.map(row=>row.text).join(t(' or ',' ou '))}{own && marked(own,'information','classifications') && <Mark t={t}/>}</>
      : context?.discipline!=='DWS' && r?.protectionStyle && <> · {label(t,r.protectionStyle)}{marked(pitch,'roped','protectionStyle') && <Mark t={t}/>}</>}
    {r?.boltCount != null && <> · {t('Bolts','Plaquetes')} {r.boltCount}{marked(pitch,'roped','boltCount') && <Mark t={t}/>}</>}
    {r?.aidGrade && <> · {t('Aid','Artificial')} {r.aidGrade}{marked(pitch,'roped','aidGrade') && <Mark t={t}/>}</>}
    {!!readings?.length && <div className="rx-pitch-readings">
      <small>{difficulty ? t('Grades in sources','Graus nas fontes') : t('Source grades · unconfirmed','Graus na fonte · por confirmar')}
        {own && marked(own,'information','gradeReadings') && <Mark t={t}/>}</small>
      {readings.map((reading,i)=>{
        const credits=new Set(sources?.filter(s=>reading.sourceId && s.sourceId===reading.sourceId)
          .map(s=>s.guide || s.title).filter(Boolean))
        const origin=[readingOrigin(t,reading),...credits,reading.sourceDate || reading.observedAt?.slice(0,10)]
        return <p key={i}>{reading.text} <small>{origin.filter(Boolean).join(' · ')}</small></p>
      })}
    </div>}
  </li>
}

export function Detail({ ctx, item, showMap, guide, restoreScroll }: {
  guide:GuideActions; ctx: Context; item: Item; showMap?: () => void; restoreScroll:(checkingAccess:boolean)=>void
}) {
  const { t, navigate, access, development } = ctx
  const { id, kind, details, view } = item
  const history=details.routeHistory
  const scope = useAccessScope(ctx,item)
  useLayoutEffect(() => restoreScroll(scope.loading), [restoreScroll,scope.loading])
  const may = (key: string) => development && access.actions.includes(key)
  const owner = view?.ancestors.at(-1)
  const tools = contextualActions({ id, kind, parentId: item.parentId, lifecycle: item.lifecycle,
    rockId: details.climb?.rockId, parentKind: owner?.id === item.parentId ? owner?.kind : undefined,
    positioned: !!(item.geometry || item.extent) }, may, development && access.development)
  // The first two stay one tap away; the rest follow in the menu so a narrow pane never wraps into a wall of buttons.
  const direct = tools.length > 3 ? 2 : 3
  // The compact child summaries lack problem counts. Resolve all boulders
  // together and preserve the owner's order, labels and non-boulder entries.
  const sector=kind==='SECTOR'
  const inventory=useRead<PageData>(ctx,sector ? browsePath('items',new URLSearchParams({within:id,mode:'FLAT',limit:'5000'}),access):null,
    {load:readSector,acrossRefresh:true})
  const checkChildren = !sector && !access.development && view?.children.some(c => c.kind === 'BOULDER')
  const related = useRead<PageData>(ctx, checkChildren || (!sector && !view && item.hasChildren)
    ? browsePath('items', new URLSearchParams({related:id, limit:checkChildren ? '5000' : '100'}), access) : null)
  const visible = new Set(related.data?.items.map(c => c.id))
  const children = view?.children.filter(c => !checkChildren || c.kind !== 'BOULDER' || visible.has(c.id)).map(c=>{
    const routeContext=details.childFacts?.[c.id]?.routeContext
    return routeContext?{...c,routeContext}:c
  })
    ?? inventory.data?.items.filter(child=>child.parentId===id) ?? related.data?.items ?? []
  const ids = kind === 'ROUTE' ? details.route?.pitchIds ?? [] : []
  const pitches = orderedPitches(ids,children)
  const pitchOwner=matchingPitch(item,usePitchDirectory(ctx,[item]).data)
  const readable=pitches.flatMap(p=>p?[p.id]:[])
  const pitchPaths=readable.length ? [...new Set([item.parentId,id])].flatMap(related=>related?[browsePath('items',
    new URLSearchParams({related,kind:'PITCH',mode:'FLAT',limit:'5000'}),access)]:[]) : []
  const sequence=useRead<Map<string,Item>,PageData|Item>(ctx,
    readable.length?JSON.stringify([readable,pitchPaths]):null,{load:readSequence})
  const accessEntries = view?.access ?? []
  const paths = new Set(accessEntries.map(child => child.id))
  const credits = view?.credits ?? item.provenance?.documents?.map(doc => ({label:doc.title,url:doc.url}))
  const walk = kind === 'APPROACH' && item.geometry?.type === 'LineString' ? view?.walks?.[id] : undefined
  const guideMap = ctx.params.get('guideMap')
  const returnToMap = kind==='BOULDER' && item.parentId && guideMap?.startsWith(item.parentId+'/')
    && /^[a-f0-9]{64}$/.test(guideMap.slice(item.parentId.length+1))
  const copy = accessText(item.description)
  const description = kind === 'PARKING' ? [copy.description, ...copy.notes].filter(Boolean).join('\n\n') : copy.description
  const difficulty = grade(item)
  return <article className="rx-detail">
    <Crumbs ctx={ctx} item={item} />
    {returnToMap && <Button flat onClick={()=>ctx.navigate('explore',{selected:item.parentId,search:null})}>
      {t('Back to guide map','Voltar ao mapa do guia')}</Button>}
    <div><small>{label(t,kind)}{unlocated(item) && <> · {t('Unlocated','Por localizar')}</>}</small>
      <h2><ObjectIcon kind={item.kind} context="heading" mix={item.details.disciplineMix} lang={ctx.lang}/><GuideName item={item} t={t} /> {difficulty && !details.gradeDerived && <span className="rx-grade">{difficulty}{marked(item,'grade') && <Mark t={t} />}</span>}</h2>
      <RouteFacts context={details.routeContext} entry={item} t={t}/>
      {kind==='ROUTE' && details.route?.variantStatus && <p>{details.route.variantStatus==='PROJECT'
        ? t('Project','Projeto') : details.route.variantStatus==='ESTABLISHED'
          ? t('Established route','Via estabelecida') : t('Status unknown','Estado desconhecido')}</p>}
      {kind==='ROUTE' && details.variantBase && details.variantBase.id===details.route?.variantOfId &&
        <button type="button" className="rx-pitch-owner" onClick={()=>navigate('explore',{selected:details.variantBase!.id})}>
          {t('Variant of','Variante de')} · {[details.variantBase.printedLabel,details.variantBase.name].filter(Boolean).join(' · ')}
        </button>}
      {kind==='ROUTE' && details.routeVariants?.map(peer=>
        <button type="button" className="rx-pitch-owner" key={peer.id} onClick={()=>navigate('explore',{selected:peer.id})}>
          {t('Variant','Variante')} · {[peer.printedLabel,peer.name].filter(Boolean).join(' · ')}
        </button>)}
      {pitchOwner && <button className="rx-pitch-owner" type="button" onClick={()=>navigate('explore',{selected:pitchOwner.owner.id})}>
        {t('Route','Via')} · <GuideName item={pitchOwner.owner} t={t}/>{pitchOwner.suffix}
      </button>}
      <Disciplines mix={details.disciplineMix} t={t}/>
      {view && view.counts.climbs > 0 && !isClimb(kind) && <small>{t('Problems','Problemas')} {view.counts.problems} · {t('Routes','Vias')} {view.counts.routes}</small>}
    </div>
    <Restrictions scope={scope} ctx={ctx} item={item} />
    <div className="rx-actions">
      {!history && isClimb(kind) && <Button variant="primary" icon={<BookPlus />} onClick={() => navigate('log',{selected:id})}>{details.route?.variantStatus==='PROJECT'?t('Log activity','Registar atividade'):t('Log ascent','Registar ascensão')}</Button>}
      {!history && showMap && (kind !== 'APPROACH' || !!walk) && <Button icon={<MapPinned />} onClick={showMap}>{t('Show on map','Ver no mapa')}</Button>}
      <Button icon={<BookmarkPlus />} onClick={() => navigate('collections',{selected:id})}>{t('Save','Guardar')}</Button>
      {tools.slice(0, direct).map(action => { const Icon = toolIcons[action.id]; return <Button key={action.id} icon={<Icon />}
        data-tool-action={action.id} onClick={() => navigate(action.page, action.changes)}>{t(...action.label)}</Button> })}
      {tools.length > direct && <ActionMenu placement="bottomRight" actions={tools.slice(direct).map(action => { const Icon = toolIcons[action.id]; return {
        key: action.id, label: t(...action.label), icon: <Icon size={16} />, danger: action.id === 'bust', onClick: () => navigate(action.page, action.changes)
      } })}><Button icon={<Ellipsis />} aria-label={t('More actions','Mais ações')} aria-haspopup="menu" /></ActionMenu>}
    </div>
    {['REGION','AREA','SECTOR'].includes(kind) && asksForClimbs(filters(ctx.params)) && ctx.params.get('within') !== id &&
      <Button onClick={() => navigate('explore',{within:id,show:'climbs',selected:null,view:'list',offset:null})}>{t('Show matching climbs here','Mostrar escaladas correspondentes')}</Button>}
    {guidePlace(item) && <PlaceMaps key={'maps-'+id} item={item} ctx={ctx} />}
    {details.originals?.length && ctx.openOriginal ? <div className="rx-actions">
      {details.originals.map(ref=><Button key={ref.book+'/'+ref.page} icon={<BookOpen />} title={ref.title}
        onClick={()=>ctx.openOriginal?.(ref.book,ref.page)}>
        {guidePlace(item)
          ? t('Related guide pages','Páginas relacionadas do guia')+' · '+ref.title+' · '+ref.page
          : details.originals!.length===1?t('Guide reference','Referência do guia'):ref.title}
      </Button>)}
    </div> : null}
    {history && <Alert tone="warning" title={history.status==='DESTROYED'
      ? t('Historical route · Destroyed','Via histórica · Destruída') : t('Historical route','Via histórica')}
      detail={history.reason+' · '+history.guide} />}
    {!!details.obsolete && <Alert tone="warning" title={t('Awaiting an update','A aguardar atualização')} />}
    {!!details.verification?.unverified.length && <Alert tone="warning" title={t('Unverified information','Informação por confirmar')}
      detail={details.verification.unverified.map(mark => (mark.key ?? mark.field) + (mark.note ? ' · ' + mark.note : '')).join(', ')} />}
    {kind === 'APPROACH' && !!details.connectorRanges?.length && <Alert tone="info" title={t('Part of this path is estimated','Parte deste trilho é estimada')} />}
    {['BOULDER','CLIFF','AREA','SECTOR','REGION'].includes(kind) && !item.geometry && !item.extent &&
      <Alert tone="info" title={t('Position unknown','Posição desconhecida')}
        detail={browseFrame(item)
          ? t('The map frames this group by what it holds. No position is recorded for the group itself.',
              'O mapa enquadra o conjunto pelo que ele contém. O conjunto não tem posição própria registada.')
          : t('A dotted pin is for browsing only. Do not use it for directions.','O marcador pontilhado serve apenas para consulta. Não o use para navegação.')} />}
    {!history && isClimb(kind) && item.view?.ancestors.at(-1)?.kind==='SECTOR' && !details.climb?.rockId &&
      <Alert tone="info" title={t('Exact rock pending','Rocha por identificar')} />}
    {kind === 'PATH_SEGMENT' && <section className="rx-there">
      {unlocated(item) ? <h3>{t('Recorded line unavailable','Linha registada indisponível')}</h3> : <>
        <h3>{t('Mapped path segment','Troço de caminho no mapa')}</h3>
        <p>{lineAccuracy(item,t)}</p>
        <p>{t('The circles mark the ends of the recorded line. They do not identify a trailhead or destination.',
          'Os círculos marcam os extremos da linha registada. Não identificam o início do percurso nem o destino.')}</p>
      </>}
      <strong>{t('For reference only. Do not use for navigation. This segment does not establish a continuous approach or permission to pass.',
        'Apenas para consulta. Não usar para navegação. Este troço não confirma uma aproximação contínua nem autorização de passagem.')}</strong>
    </section>}
    {kind !== 'PATH_SEGMENT' && kind !== 'APPROACH' && details.approximate && (item.extent || item.geometry) && <Alert tone="info" title={details.certainty==='UNKNOWN'
      ? t('Location unknown','Localização desconhecida') : details.veryRough || details.certainty==='VERY_UNCERTAIN'
      ? t('Very uncertain location','Localização muito incerta') : details.sketch || details.certainty==='ESTIMATED'
      ? t('Estimated location','Localização estimada') : t('Approximate location','Localização aproximada')}
      detail={['REGION','AREA','SECTOR'].includes(kind)
        ? [details.horizontalUncertaintyMetres != null && t('Horizontal uncertainty','Incerteza horizontal')+' · '+metres(details.horizontalUncertaintyMetres),
            t('For orientation only. Check the approach separately.','Apenas para orientação. Consulte a aproximação em separado.')].filter(Boolean).join('. ')
        : metres(details.horizontalUncertaintyMetres)} />}
    <GuideDescription ctx={ctx} scope={scope} item={item} description={description}/>
    {!sector && <Gallery key={item.id} item={item} ctx={ctx} childrenHere={children}/>}
    {kind === 'APPROACH' && <ApproachFacts scope={scope} ctx={ctx} item={item} />}
    <SourceLocation item={item} ctx={ctx} />
    <Facts item={item} ctx={ctx} />
    {pitches.length > 0 && <section>
      <h3>{t('Pitch sequence','Sequência de largos')}</h3>
      <ol>{pitches.map((pitch,index) => {
        if (!pitch) return <li key={index}>{t('Pitch unavailable','Largo indisponível')}</li>
        return <PitchSummary key={pitch.id+":"+index} ctx={ctx} pitch={pitch} own={sequence.data?.get(pitch.id)} loading={sequence.loading}/>
      })}</ol>
    </section>}
    {details.endsShortMetres != null && <Alert tone="warning" title={t('Approach ends short of the sector','A aproximação termina antes do setor')}
      detail={metres(details.endsShortMetres)} />}
    {!history && <FacilityReferences ctx={ctx} item={item} />}
    {kind === 'PARKING' && <FromParking key={id} scope={scope} ctx={ctx} item={item} />}
    {!history && <GettingThere scope={scope} key={'access-' + id} ctx={ctx} item={item} />}
    {inventory.loading && !inventory.data && <p role="status">{t('Loading sector…','A carregar setor…')}</p>}
    {inventory.failed && <Button onClick={inventory.retry}>{t('Retry sector','Tentar carregar setor novamente')}</Button>}
    {inventory.data && <SectorGuide ctx={ctx} item={item} rows={inventory.data.items} guide={guide}/>}
    <Here key={'here-' + id} ctx={ctx} item={item} entries={children.filter(child => !paths.has(child.id) && !ids.includes(child.id)
      && !(sector && child.kind==='BOULDER') && !(kind==='BOULDER' && child.kind==='PROBLEM'))} />
    {(children.length > 0 || item.hasChildren) && <Button onClick={() => navigate('explore',{within:id,selected:null,view:'list',offset:null})}>
      {t('Search within','Pesquisar neste local')}</Button>}
    {!!details.historicalRoutes?.length && <section>
      <h3>{t('Historical routes','Vias históricas')}</h3>
      {details.historicalRoutes.map(r=><Button key={r.id} flat onClick={()=>navigate('explore',{selected:r.id})}>{r.name}</Button>)}
    </section>}
    <section><h3>{t('Sources','Fontes')}</h3>
      {credits?.length ? credits.map((credit,i) => <p key={i}>{safe(credit.url)
        ? <a rel="noreferrer" target="_blank" href={safe(credit.url)}>{credit.label}</a> : credit.label}</p>) : label(t,item.source)}
    </section>
  </article>
}
