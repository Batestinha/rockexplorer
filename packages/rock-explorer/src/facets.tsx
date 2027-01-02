import { choices, facets, type Facet } from '@topomare/rockexplorer/climbing/explorer-filters'
import { ROCK_TYPE_LEAVES } from '@topomare/rockexplorer/map/rock-types'
import type { Translate } from './records'

const titles = {
  quality:['Quality','Qualidade'], landing:['Landing','Receção'], angle:['Wall angle','Inclinação'],
  movement:['Movement','Movimentos'], holds:['Holds','Presas'], rock:['Rock type','Tipo de rocha'],
  traits:['Required characteristics','Características obrigatórias']
} as const
const labels: Record<string,[string,string]> = {
  RATED:['Rated','Com avaliação'], UNRATED:['Unrated','Sem avaliação'],
  SLAB:['Slab','Placa'], VERTICAL:['Vertical','Vertical'], OVERHANG:['Overhang','Extraprumo'], ROOF:['Roof','Teto'],
  CRIMP:['Crimp','Reglete'], EDGE:['Edge','Aresta'], SLOPER:['Sloper','Aderência'], POCKET:['Pocket','Buraco'],
  JUG:['Jug','Presa grande'], PINCH:['Pinch','Pinça'], CRACK:['Crack','Fenda'], HUECO:['Hueco','Cavidade'],
  COMPRESSION:['Compression','Compressão'], DYNAMIC:['Dynamic','Dinâmico'], POWERFUL:['Power','Força'],
  TECHNICAL:['Technical','Técnico'], BALANCE:['Balance','Equilíbrio'], ENDURANCE:['Endurance','Resistência'],
  MANTLE:['Mantle','Saída em apoio'], LAYBACK:['Layback','Dülfer'], JAMMING:['Jamming','Entalamento'],
  SIT_START:['Sit start','Início sentado'], TRAVERSE:['Traverse','Travessia'], HIGHBALL:['Highball','Bloco alto'],
  MORPHO:['Reach dependent','Morfológico'], TIDE_DEPENDENT:['Tide dependent','Depende da maré']
}
export function facetLabel(t:Translate, key:Facet, value:string) {
  if (key === 'rock') {
    const leaf = ROCK_TYPE_LEAVES.find(leaf => leaf.id === value)
    return leaf ? t(leaf.name,leaf.portuguese) : value
  }
  if (labels[value]) return t(...labels[value]!)
  return value === '3' ? '3 ★' : value + ' ★ ' + t('and up','ou mais')
}
export const facetTitle = (t:Translate,key:Facet) => t(titles[key][0],titles[key][1])

export function ClimbFacets({t,values,change}:{
  t:Translate; values:URLSearchParams; change:(key:Facet,value:string)=>void
}) {
  const roped = ['ROPED','DWS'].includes(values.get('discipline')??'')
  function select(key:Facet) {
    const options = choices[key].map(value => ({value,label:facetLabel(t,key,value)}))
    if (key === 'rock') options.sort((a,b) => a.label.localeCompare(b.label))
    return <label><span>{facetTitle(t,key)}</span>
      <select value={values.get(key) ?? ''} onChange={e => change(key,e.target.value)}>
        <option value="">{t('Any','Qualquer')}</option>
        {options.map(({value,label}) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  }
  return <>
    <div>{select('quality')}{!roped && select('landing')}</div>
    <small>{t('Minimum quality uses a three-star scale. Ratings without a known scale appear under Rated.',
      'A qualidade mínima usa uma escala de três estrelas. As avaliações sem escala conhecida aparecem em Com avaliação.')}</small>
    {select('rock')}
    {facets.filter(key => ['traits','angle','movement','holds'].includes(key)).map(key => {
      const current = values.get(key)?.split(',') ?? []
      return <fieldset className="rx-facets" key={key}>
        <legend>{facetTitle(t,key)} · {key === 'traits' ? t('all','todas') : t('any','qualquer')}</legend>
        {choices[key].filter(value => !roped || !['HIGHBALL','SIT_START','TRAVERSE'].includes(value)).map(value =>
          <button type="button" key={value} aria-pressed={current.includes(value)}
            onClick={() => change(key,(current.includes(value) ? current.filter(v => v !== value) : [...current,value]).join(','))}>
            {facetLabel(t,key,value)}
          </button>)}
      </fieldset>
    })}
  </>
}
