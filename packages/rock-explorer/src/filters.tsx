import {LocationFilters} from './LocationFilters'
import {levels} from './location-filter'
import { facets } from '@topomare/rockexplorer/climbing/explorer-filters'
import { ClimbFacets } from './facets'
import {ObjectIcon} from '@topomare/rockexplorer/ObjectIcon'
import { useState } from 'react'
import { Alert, Button, DialogPanel, Input } from '@topomare/ui'
import type { Context } from '@rock/contract'
import { isClimb, kinds, label } from './records'

const fields = [...levels,'kind','discipline','protectionStyle','minimumGrade','maximumGrade','minimumPitches','maximumPitches',
  'facilityClimbing','facilityBoard','source','sort',...facets] as const
type Key = typeof fields[number]
export const clearFilters = Object.fromEntries(fields.map(key => [key, null]))
export function filters(params: URLSearchParams) {
  const values = new URLSearchParams()
  for (const key of [...fields, 'q', 'within', 'bounds', 'placeUnknown']) {
    const value = params.get(key)
    if (value) values.set(key, value)
  }
  return values
}

/** Whether the filters ask for climbs, which are then shown by the sectors they lie in. */
export function asksForClimbs(query: URLSearchParams) {
  return isClimb(query.get('kind') ?? '') || (!query.has('kind') &&
    ['discipline','protectionStyle','minimumGrade','maximumGrade','minimumPitches','maximumPitches',...facets].some(key => query.has(key)))
}

function scale(roped: boolean) {
  const grades = roped ? ['1','2','3','3+','4a','4b','4c'] : ['3','3+','4-','4','4+','5','5+']
  for (let n = roped ? 5 : 6; n <= 9; n++) {
    for (const letter of roped ? 'abc' : 'ABC') grades.push(n + letter, n + letter + '+')
  }
  return grades
}
export function Filters({ ctx, close }: { ctx: Context; close: () => void }) {
  const { t, params, navigate } = ctx
  const [values, setValues] = useState(() => filters(params))
  const get = (key: Key) => values.get(key) || ''
  const gym = get('kind') === 'CLIMBING_FACILITY'
  const discipline = get('discipline')
  const roped = discipline === 'ROPED'
  const grades = scale(roped || discipline==='DWS')
  const invalidGrade = get('minimumGrade') && get('maximumGrade') &&
    grades.indexOf(get('minimumGrade')) > grades.indexOf(get('maximumGrade'))
  const invalidPitch = get('minimumPitches') && get('maximumPitches') &&
    Number(get('minimumPitches')) > Number(get('maximumPitches'))
  function change(key: Key, value: string) {
    const next = new URLSearchParams(values)
    if (key === 'kind') {
      next.delete('facilityClimbing')
      next.delete('facilityBoard')
      if (value === 'PROBLEM') next.set('discipline','BOULDERING')
      else if (value === 'ROUTE' || value === 'PITCH') { if(discipline==='BOULDERING')next.delete('discipline') }
      else if (value) next.delete('discipline')
    }
    if (key === 'discipline' && !(['ROUTE','PITCH'].includes(get('kind')) && value!=='BOULDERING')) next.delete('kind')
    if (key === 'discipline' || (key === 'kind' && value)) {
      for (const k of ['protectionStyle','minimumGrade','maximumGrade','minimumPitches','maximumPitches']) next.delete(k)
    }
    if (key === 'kind' && value && !isClimb(value)) for (const facet of facets) next.delete(facet)
    if (['ROPED','DWS'].includes(key==='discipline'?value:next.get('discipline')??'')) {
      next.delete('landing')
      const traits = next.get('traits')?.split(',').filter(v => !['HIGHBALL','SIT_START','TRAVERSE'].includes(v))
      if (traits?.length) next.set('traits',traits.join(','))
      else next.delete('traits')
    }
    if (value) next.set(key, value)
    else next.delete(key)
    setValues(next)
  }
  function select(key: Key, title: string, options: string[], empty = t('Any','Qualquer')) {
    return <label><span>{key === 'kind' && get(key) && <ObjectIcon kind={get(key)} context="type"/>} {title}</span>
      <select value={get(key)} onChange={event => change(key, event.target.value)}>
        <option value="">{empty}</option>
        {options.map(value => <option key={value} value={value}>{grades.includes(value) ? value : label(t, value)}</option>)}
      </select>
    </label>
  }
  function apply() {
    navigate('explore', {
      ...Object.fromEntries(fields.map(key => [key, get(key) || null])),
      // An order of climbs only shows in a list of climbs.
      show: ['GRADE','QUALITY','UPDATED'].includes(get('sort')) ? 'climbs' : null,
      ...(levels.some(level=>values.has(level))?{list:null}:{}),
      selected: null, offset: null, search: null
    })
    close()
  }
  return <DialogPanel open unmountOnClose title={t('Filters','Filtros')} onDismiss={close} closable={false}
    actions={<>
      <Button flat onClick={() => setValues(new URLSearchParams())}>{t('Reset','Repor')}</Button>
      <Button onClick={close}>{t('Cancel','Cancelar')}</Button>
      <Button variant="primary" type="submit" form="rx-filters">{t('Apply','Aplicar')}</Button>
    </>}>
    <form className="rx-form" id="rx-filters" onSubmit={event => { event.preventDefault(); if (!invalidGrade && !invalidPitch) apply() }}>
      <LocationFilters ctx={ctx} values={values} change={change}/>
      {select('kind', t('Type','Tipo'), Object.keys(kinds))}
      {gym ? <>
        {select('facilityClimbing', t('Climbing','Escalada'), ['BOULDERING','ROPED','BOTH','BOARDS'])}
        {select('facilityBoard', t('Training board','Painel de treino'), ['KILTER','TENSION','TENSION_2','MOON','QUANTUM','SPRAY','OTHER'])}
      </> : <>
        {select('discipline', t('Discipline','Modalidade'), ['BOULDERING','ROPED','DWS'])}
        {!discipline && !get('kind') && <small>{t('Choose a discipline to filter by grade.','Escolha uma modalidade para filtrar por grau.')}</small>}
        {(roped||discipline==='DWS') && <small>{t('A matching grade may apply only under the conditions shown.','Um grau pode aplicar-se apenas nas condições indicadas.')}</small>}
        {discipline && <div>
          {select('minimumGrade', t('Min grade','Grau mínimo'), grades)}
          {select('maximumGrade', t('Max grade','Grau máximo'), grades)}
        </div>}
        {roped && <>
          {select('protectionStyle', t('Protection','Proteção'), ['SPORT','TRAD','MIXED','UNKNOWN'])}
          <div>
            <label>{t('Min pitches','Mín. de largos')}<Input type="number" min={1} max={100}
              value={get('minimumPitches')} onChange={event => change('minimumPitches', event.target.value)} /></label>
            <label>{t('Max pitches','Máx. de largos')}<Input type="number" min={1} max={100}
              value={get('maximumPitches')} onChange={event => change('maximumPitches', event.target.value)} /></label>
          </div>
        </>}
        {(!get('kind') || isClimb(get('kind'))) && <ClimbFacets t={t} values={values} change={change} />}
        {(invalidGrade || invalidPitch) && <Alert tone="error" title={t('The minimum exceeds the maximum.','O mínimo é superior ao máximo.')} />}
      </>}
      {select('source', t('Source','Fonte'), ['ROCKDEV','CLIMBING_INGEST','ROCKEXPLORER'])}
      {select('sort', t('Sort by','Ordenar por'), ['GRADE','QUALITY','UPDATED'], params.get('q') ? t('Best match','Mais relevante') : label(t, 'NAME'))}
    </form>
  </DialogPanel>
}
