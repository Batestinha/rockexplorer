/** Presentation of explicit source assessment work, never inferred from missing geometry,
 * a missing photograph/map or a climb's incomplete state. The owner remains the authority. */
import {ClimbProcessingSchema} from './climb-details.js';
import {PendingGuideMapsSchema} from './ingestion-preparation.js';

export type PendingSourceAssessment={element:'location'|'container_maps';reason:string;sectorId:string};

type Dict=Record<string,unknown>;
const object=(value:unknown):Dict|undefined=>value&&typeof value==='object'&&!Array.isArray(value)?value as Dict:undefined;
const text=(value:unknown):value is string=>typeof value==='string'&&Boolean(value.trim());
function sector(value:unknown){
 const v=object(value);if(v?.kind!=='SECTOR')return undefined;
 // The editor browse's thin path uses place:<canonical id>. A canonical
 // explorer path/record uses id, and the editor place's own node has placeId.
 return text(v.placeId)?v.placeId:text(v.nodeId)&&v.nodeId.startsWith('place:')?v.nodeId.slice(6):text(v.id)?v.id:undefined;
}

/** Pass the current projected record (or the typed thin editor node) and its
 * owner-supplied ancestors. An adjacent record may share a sector's *map*
 * pending state, but never a different climb's location processing. */
export function sourceAssessmentPending(value:unknown,ancestors:readonly unknown[]=[]):PendingSourceAssessment[]{
 const v=object(value);
 if(!v)return [];
 const contexts=[v,...ancestors.map(object).filter((part):part is Dict=>Boolean(part))];
 const sectors=contexts.map(sector).filter(text);
 const found:PendingSourceAssessment[]=[];
 const climb=object(v.climb)??v;
 if(Array.isArray(climb.processing))for(const raw of climb.processing){
   const parsed=ClimbProcessingSchema.safeParse(raw);
   if(!parsed.success)continue;
   const p=parsed.data;
   if(p.status!=='PENDING'||(p.element!=='location'&&p.element!=='container_maps')||!p.sourceAssessment)continue;
   const {sectorId}=p.sourceAssessment;
   if(!sectors.length||sectors.includes(sectorId))found.push({element:p.element,reason:p.reason,sectorId});
 }
 for(const context of contexts){
   const sectorId=sector(context);
   if(!sectorId)continue;
   const parsed=PendingGuideMapsSchema.safeParse(object(context.container)?.guideMaps??context.guideMaps);
   if(parsed.success&&parsed.data.source.sectorId===sectorId)
     found.push({element:'container_maps',reason:parsed.data.reason,sectorId});
 }
 return [...new Map(found.map(p=>[JSON.stringify([p.element,p.sectorId,p.reason]),p])).values()];
}
