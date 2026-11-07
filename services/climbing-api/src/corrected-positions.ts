import {z} from 'zod';
import {PointSchema} from '../../../dist/climbing/model.js';
import {canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';

export const SourceIdParamSchema=z.string().min(1).max(512).regex(/^[-_.:a-zA-Z0-9]+$/u);
export type CorrectedPosition={subjectId:string;point:[number,number];uncertaintyMetres:number|null;correctedAt:string};

/** The point a person gave this record, when it is not the point its sources
 * state. A correction that merely keeps the projected point, or that only
 * changes another spatial field, is not a human position. */
export function humanCorrectedPoint(state:RecordState):{point:[number,number];uncertaintyMetres:number|null}|null{
  if(!Object.hasOwn(state.corrections,'spatial'))return null;
  const corrected=state.corrections.spatial;
  if(!corrected?.point)return null;
  const point=PointSchema.parse(corrected.point);
  const {spatial:_spatial,...rest}=state.corrections;
  let projected:z.infer<typeof PointSchema>|null=null;
  try{projected=resolveRecordState({...state,corrections:rest}).spatial.point;}
  catch{projected=null;} // A record that only resolves with its corrections has no source point to fall back on.
  if(projected&&canonicalValue(projected)===canonicalValue(point))return null;
  return {point:[point.coordinates[0],point.coordinates[1]],uncertaintyMetres:corrected.horizontalUncertaintyMetres??null};
}

/** Human-placed points of the records bound to one source, keyed by that
 * source's subject ids, so the producer can anchor its own drawings on them.
 * Archived records anchor nothing. */
export function humanCorrectedPositions(sourceId:string,rows:readonly {state:RecordState;correctedAt:string}[]):CorrectedPosition[]{
  const positions:CorrectedPosition[]=[];
  for(const {state,correctedAt} of rows){
    if(state.record.stage==='ARCHIVED')continue;
    const corrected=humanCorrectedPoint(state);
    if(!corrected)continue;
    const subjects=[...new Set(state.record.sources.filter(s=>s.sourceId===sourceId).map(s=>s.subjectId))].sort();
    for(const subjectId of subjects)positions.push({subjectId,...corrected,correctedAt:new Date(correctedAt).toISOString()});
  }
  return positions.sort((a,b)=>a.subjectId.localeCompare(b.subjectId));
}
