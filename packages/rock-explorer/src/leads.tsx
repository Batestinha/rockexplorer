import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
// Leads as a list, beside the places: the same leads the map draws, narrowed by the same switches and filters, in an
// order the reader chooses. The default order weighs climbing potential by how much is known; every other order puts
// what it cannot measure last. Nothing is invented for a value nobody measured: it reads as unknown.
import { useEffect, useMemo, useState } from 'react'
import { AdwaitaStatusPage, Button, LoadingIndicator } from '@topomare/ui'
import { ChevronRight, SearchX } from 'lucide-react'
import type { Context } from '@rock/contract'
import { leadFilterCount, leadQuery, useExplorationSettings, writeExploration, type ExplorationSettings, type LeadSort, type LeadSummary } from './exploration'
import { useRead } from './records'

type T = Context['t']
const areaTypes: Record<string, [string, string]> = {
  COMPLEX_CLUSTER: ['Rock cluster', 'Aglomerado de rocha'], ROCKFALL_RECEIVING: ['Rockfall receiving area', 'Zona de receção de blocos'],
  EXPOSED_BEDROCK: ['Exposed bedrock', 'Rocha exposta'], UNCLASSIFIED: ['Imported area', 'Área importada']
}
export function leadTitle(lead: Pick<LeadSummary, 'label' | 'target' | 'scope' | 'areaType'>, t: T) {
  if (lead.label) return lead.label
  const type = lead.scope === 'AREA' ? areaTypes[lead.areaType ?? ''] : undefined
  if (type) return t(...type)
  if (lead.scope === 'AREA') return lead.target === 'CLIFF' ? t('Cliff terrain', 'Terreno de falésia') : t('Boulder terrain', 'Terreno de blocos')
  return lead.target === 'CLIFF' ? t('Possible cliff', 'Possível falésia') : t('Possible boulder', 'Possível bloco')
}
const sorts: [LeadSort, string, string][] = [
  ['DEFAULT', 'Potential, weighed by what is known', 'Potencial, pesado pelo que se sabe'], ['CONFIDENCE', 'Confidence', 'Confiança'], ['DISTANCE', 'Distance from me', 'Distância até mim'],
  ['HEIGHT', 'Height', 'Altura'], ['AREA', 'Area', 'Área'], ['POTENTIAL', 'Exploration potential', 'Potencial de exploração'], ['ACCESSIBILITY', 'Accessibility', 'Acessibilidade'],
  ['UNCERTAINTY', 'Least known first', 'Menos conhecidas primeiro'], ['NEWEST', 'Newest', 'Mais recentes']
]
const share = (value: number | null | undefined) => value == null ? null : Math.round(value * 100) + ' %'
function metres(value: number, lang: string) {
  return value >= 1000 ? (value / 1000).toLocaleString(lang, { maximumFractionDigits: 1 }) + ' km' : Math.round(value).toLocaleString(lang) + ' m'
}
function squareMetres(value: number, lang: string) {
  return value >= 10000 ? (value / 10000).toLocaleString(lang, { maximumFractionDigits: 1 }) + ' ha' : Math.round(value).toLocaleString(lang) + ' m²'
}
/** The measure the chosen order goes by, for the end of a row. Unknown is said, not left blank. */
function measure(lead: LeadSummary, sort: LeadSort, t: T, lang: string) {
  const unknown = t('Unknown', 'Desconhecido')
  if (sort === 'DISTANCE') return lead.distanceMetres === undefined ? unknown : metres(lead.distanceMetres, lang)
  if (sort === 'HEIGHT') return lead.heightMetres == null ? unknown : lead.heightMetres.toLocaleString(lang, { maximumFractionDigits: 1 }) + ' m'
  if (sort === 'AREA') return lead.areaSquareMetres == null ? unknown : squareMetres(lead.areaSquareMetres, lang)
  if (sort === 'POTENTIAL') return share(lead.potential) ?? unknown
  if (sort === 'ACCESSIBILITY') return share(lead.accessibility) ?? unknown
  if (sort === 'UNCERTAINTY') return share(lead.uncertainty) ?? unknown
  if (sort === 'NEWEST') return lead.createdAt ? new Date(lead.createdAt).toLocaleDateString(lang) : unknown
  return share(lead.confidence) ?? unknown
}
function facts(lead: LeadSummary, t: T, lang: string) {
  const resolution: Record<string, [string, string]> = { CONFIRMED: ['Confirmed', 'Confirmada'], ALREADY_KNOWN: ['Already known', 'Já conhecida'], COMPLETED: ['Completed', 'Concluída'], BUSTED: ['Busted', 'Sem interesse'] }
  return [
    lead.scope === 'AREA' ? (lead.target === 'CLIFF' ? t('Cliff terrain', 'Terreno de falésia') : t('Boulder terrain', 'Terreno de blocos')) : lead.target === 'CLIFF' ? t('Cliff', 'Falésia') : t('Boulder', 'Bloco'),
    resolution[lead.resolution] ? t(...resolution[lead.resolution]!) : null,
    t('confidence', 'confiança') + ' ' + (share(lead.confidence) ?? t('unknown', 'desconhecida')),
    lead.heightMetres != null ? lead.heightMetres.toLocaleString(lang, { maximumFractionDigits: 1 }) + ' m' : null,
    lead.scope === 'AREA' ? t('searched', 'percorrido') + ' ' + (share(lead.searched?.share) ?? t('not recorded', 'sem registo')) : null,
    lead.discoveryCount ? lead.discoveryCount.toLocaleString(lang) + ' ' + (lead.discoveryCount === 1 ? t('find', 'descoberta') : t('finds', 'descobertas')) : null,
    lead.findingCount ? t('visited', 'visitada') : null
  ].filter(Boolean).join(' · ')
}

function Page({ ctx, path, sort, more, last }: { ctx: Context; path: string; sort: LeadSort; more: (cursor: string) => void; last: boolean }) {
  const { t, lang, navigate, params } = ctx
  const read = useRead<{ leads: LeadSummary[]; nextCursor: string | null }>(ctx, path, { acrossRefresh: true })
  if (read.failed) return <AdwaitaStatusPage title={t('Could not load leads', 'Não foi possível carregar as pistas')} action={<Button onClick={read.retry}>{t('Try again', 'Tentar novamente')}</Button>} />
  if (!read.data) return <LoadingIndicator label={t('Searching…', 'A pesquisar…')} />
  const { leads, nextCursor } = read.data
  const open = params.get('lead')
  return <>
    {leads.length > 0 && <ul className="rx-group" data-lead-page>
      {leads.map(lead => <li key={lead.id}>
        <button type="button" className="rx-row" data-lead={lead.id} aria-current={open === lead.id || undefined}
          onClick={() => navigate('lead', { lead: lead.id, selected: null, at: null, reported: null })}>
          <span className="rx-icon" aria-hidden><ObjectIcon kind="LEAD" target={lead.target} areaType={lead.scope === 'AREA' ? lead.areaType ?? 'UNCLASSIFIED' : null} busted={lead.resolution === 'BUSTED'} /></span>
          <span className="rx-entry"><strong>{leadTitle(lead, t)}</strong><small>{facts(lead, t, lang)}</small></span>
          <strong className="rx-grade" data-measure>{measure(lead, sort, t, lang)}</strong>
          <ChevronRight className="rx-next" aria-hidden size={16} />
        </button>
      </li>)}
    </ul>}
    {last && !leads.length && <AdwaitaStatusPage icon={<SearchX />} title={t('No leads match', 'Nenhuma pista corresponde')}
      description={t('Change the filters, or look at another part of the map.', 'Altere os filtros ou veja outra parte do mapa.')} />}
    {last && nextCursor && <Button fullWidth onClick={() => more(nextCursor)}>{t('Show more', 'Mostrar mais')}</Button>}
  </>
}

interface Region { id: string; title: string; bounds: [number, number, number, number] }
interface Source { key: string; label: string }
/** One choice per dataset that detectors run on, named by the dataset and its region; a source already listed is not repeated. */
export function datasetSources(plans: readonly { source?: string; datasetTitle: string; regionTitle: string }[], listed: readonly string[] = []): [string, string][] {
  const found = new Map<string, string>()
  for (const plan of plans) if (plan.source && !listed.includes(plan.source) && !found.has(plan.source)) found.set(plan.source, plan.datasetTitle + ' · ' + plan.regionTitle)
  return [...found].sort((a, b) => a[1].localeCompare(b[1]))
}
function LeadFilters({ ctx, settings, regions, region, choose }: { ctx: Context; settings: ExplorationSettings; regions: Region[]; region: string; choose: (id: string) => void }) {
  const { t } = ctx
  const sources = useRead<{ sources: Source[] }>(ctx, '/development/v1/rockdev/discovery/sources', { acrossRefresh: true })
  // Registered datasets a detector runs on are sources too: each plan says which name its dataset's evidence carries.
  const plans = useRead<{ plans: { source?: string; datasetTitle: string; regionTitle: string }[] }>(ctx, '/development/v1/rockdev/detection/plans', { acrossRefresh: true })
  const datasets = datasetSources(plans.data?.plans ?? [], (sources.data?.sources ?? []).map(source => source.key))
  const check = (key: 'boulderLeads' | 'cliffLeads' | 'searchTerrain' | 'closed' | 'bustedLeads', label: string) => <label className="rx-check">
    <input type="checkbox" checked={settings[key]} onChange={event => writeExploration({ [key]: event.target.checked })} /><span>{label}</span></label>
  const select = <K extends 'visited' | 'evidence' | 'source'>(key: K, label: string, options: [string, string][]) => <label>{label}
    <select name={key} value={settings[key]} onChange={event => writeExploration({ [key]: event.target.value } as Partial<ExplorationSettings>)}>
      {options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
  const amount = (key: 'minimumConfidence' | 'minimumHeightMetres' | 'minimumAreaSquareMetres', label: string, options: [number, string][]) => <label>{label}
    <select name={key} value={String(settings[key])} onChange={event => writeExploration({ [key]: Number(event.target.value) })}>
      {options.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
  const any = t('Any', 'Qualquer')
  return <form className="rx-lead-filters" data-lead-filters aria-label={t('Lead filters', 'Filtros de pistas')} onSubmit={event => event.preventDefault()}>
    <fieldset><legend>{t('What', 'O quê')}</legend>
      {check('boulderLeads', t('Boulders', 'Blocos'))}{check('cliffLeads', t('Cliffs', 'Falésias'))}{check('searchTerrain', t('Search terrain', 'Terreno a explorar'))}
    </fieldset>
    <fieldset><legend>{t('State', 'Estado')}</legend>
      {check('closed', t('Also completed and confirmed', 'Também concluídas e confirmadas'))}{check('bustedLeads', t('Also busted', 'Também sem interesse'))}
    </fieldset>
    {regions.length > 0 && <label>{t('Where', 'Onde')}
      <select name="region" value={region} onChange={event => choose(event.target.value)}>
        <option value="">{t('Everywhere', 'Em todo o lado')}</option>
        {regions.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
    {select('source', t('Source', 'Fonte'), [['', any], ...(sources.data?.sources ?? []).map(source => [source.key, source.label] as [string, string]),
      ...datasets, ['HUMAN_REPORT', t('Reported by a person', 'Comunicada por uma pessoa')]])}
    {select('evidence', t('Evidence', 'Indícios'), [['any', any], ['detected', t('Detected', 'Detetada')], ['imported', t('Imported', 'Importada')],
      ['reported', t('Reported by a person', 'Comunicada por uma pessoa')], ['several', t('Several sources', 'Várias fontes')]])}
    {select('visited', t('Visits', 'Visitas'), [['any', any], ['unsearched', t('Nobody has looked', 'Ninguém foi ver')], ['searched', t('Someone has looked', 'Alguém foi ver')]])}
    {amount('minimumConfidence', t('Confidence at least', 'Confiança mínima'), [[0, any], [0.25, '25 %'], [0.5, '50 %'], [0.75, '75 %'], [0.9, '90 %']])}
    {amount('minimumHeightMetres', t('Height at least', 'Altura mínima'), [[0, any], [2, '2 m'], [3, '3 m'], [5, '5 m'], [10, '10 m'], [20, '20 m']])}
    {amount('minimumAreaSquareMetres', t('Area at least', 'Área mínima'), [[0, any], [100, '100 m²'], [1000, '1000 m²'], [10000, '1 ha'], [100000, '10 ha']])}
    <small>{t('A lead whose height, area or confidence nobody measured does not pass a minimum.', 'Uma pista cuja altura, área ou confiança ninguém mediu não passa um mínimo.')}</small>
  </form>
}

export function LeadResults({ ctx }: { ctx: Context }) {
  const { t, params } = ctx
  const settings = useExplorationSettings()
  const [region, choose] = useState('')
  const [filtering, show] = useState(false)
  const [near, setNear] = useState<[number, number] | null>()
  const catalogue = useRead<{ regions: Region[] }>(ctx, '/development/v1/rockdev/geography/catalogue', { acrossRefresh: true })
  const regions = catalogue.data?.regions ?? []
  const sort = settings.sort
  useEffect(() => {
    if (sort !== 'DISTANCE' || near !== undefined) return
    if (!navigator.geolocation) { setNear(null); return }
    navigator.geolocation.getCurrentPosition(position => setNear([position.coords.longitude, position.coords.latitude]), () => setNear(null), { maximumAge: 60000, timeout: 10000 })
  }, [sort, near])
  // The list is asked for on purpose: with no kind switched on it lists every kind.
  const asked = useMemo(() => settings.boulderLeads || settings.cliffLeads || settings.searchTerrain ? settings
    : { ...settings, boulderLeads: true, cliffLeads: true, searchTerrain: true }, [settings])
  const bounds = params.get('bounds')?.split(',')
  const chosen = regions.find(item => item.id === region)?.bounds.map(String)
  const box = (bounds?.length === 4 ? bounds : chosen ?? ['-180', '-90', '180', '90']) as [string, string, string, string]
  const measured = sort === 'DISTANCE' ? near : null
  const effective: LeadSort = sort === 'DISTANCE' && !measured ? 'DEFAULT' : sort
  const base = leadQuery(asked, box, { limit: '50', sort: effective, ...(measured ? { nearLongitude: String(measured[0]), nearLatitude: String(measured[1]) } : {}) }).toString()
  const [pages, setPages] = useState<{ base: string; cursors: (string | null)[] }>({ base, cursors: [null] })
  const cursors = pages.base === base ? pages.cursors : [null]
  // Changed filters start again at the top, also when they return to what they were.
  useEffect(() => { setPages(old => old.base === base ? old : { base, cursors: [null] }) }, [base])
  const narrowed = leadFilterCount(settings)
  return <section className="rx-results" aria-label={t('Leads', 'Pistas')} data-lead-list>
    <div className="rx-meta">
      <strong>{t('Leads', 'Pistas')}</strong>
      <label className="rx-sort"><span>{t('Order', 'Ordem')}</span>
        <select aria-label={t('Order', 'Ordem')} value={sort} onChange={event => writeExploration({ sort: event.target.value as LeadSort })}>
          {sorts.map(([value, english, portuguese]) => <option key={value} value={value}>{t(english, portuguese)}</option>)}</select></label>
      <Button variant={narrowed ? 'tonal' : 'text'} aria-expanded={filtering} onClick={() => show(value => !value)}>{t('Filters', 'Filtros')}{narrowed ? ' · ' + narrowed : ''}</Button>
    </div>
    <div className="rx-scroll">
      {filtering && <LeadFilters ctx={ctx} settings={settings} regions={regions} region={region} choose={choose} />}
      {sort === 'DISTANCE' && near === null && <p className="rx-hint" role="status">{t('Distance is measured from where you are. Allow this device to share its position to use it; until then the default order is shown.',
        'A distância mede-se a partir de onde está. Permita que este dispositivo partilhe a posição; até lá mostra-se a ordem habitual.')}</p>}
      {sort === 'DEFAULT' && <p className="rx-hint">{t('Ordered by climbing potential, lowered where little is known. Each lead explains its place.',
        'Ordenadas pelo potencial de escalada, reduzido onde se sabe pouco. Cada pista explica o seu lugar.')}</p>}
      {cursors.map((cursor, index) => <Page key={cursor ?? 'first'} ctx={ctx} sort={effective} last={index === cursors.length - 1}
        path={'/development/v1/rockdev/leads?' + base + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '')}
        more={next => setPages({ base, cursors: [...cursors, next] })} />)}
    </div>
  </section>
}
