import {DisciplineIcon} from '@topomare/rockexplorer/DisciplineIcon'
import {DISCIPLINES, DisciplineMixSchema, mixTotal} from '@topomare/rockexplorer/map/discipline-mix'
import {label, type Translate} from './records'

/** Only show recorded shares. A cliff or boulder alone tells us nothing about the climbs. */
export function Disciplines({mix,t}:{mix:unknown;t:Translate}){
  const values=DisciplineMixSchema.safeParse(mix).data
  if(!values || !mixTotal(values))return null
  return <div className="rx-disciplines" role="group" aria-label={t('Disciplines','Modalidades')}>
    {DISCIPLINES.map(d=>values[d] ? <span key={d}>
      <DisciplineIcon discipline={d}/>
      {d==='UNKNOWN'?t('Protection unknown','Proteção desconhecida'):label(t,d)} <b>{values[d]}</b>
    </span>:null)}
  </div>
}
