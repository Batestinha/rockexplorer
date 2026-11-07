import {ApproachClaimSchema,ServedByParkingClaimSchema,type ParkingClaimSchema} from '../../../dist/climbing/source-claims.js';
import type {Visibility} from '../../../dist/climbing/model.js';
import type {Contribution,RecordState} from '../../../dist/climbing/record-state.js';
import {DEFAULT_APPROACH_SNAP_RADIUS_METRES,joinApproachCoordinates,type ApproachCoordinate} from '../../../dist/climbing/approach-network.js';
import type {z} from 'zod';
import {emptySourceFields,type CurrentSourceFact} from './source-record.js';
import {canonicalHash} from './canonical-hash.js';
import {snapLineToSegments,type SnapCandidate} from './approach-snap.js';
import type {ImportApproachRouter} from './approach-network-client.js';

export type ReusableSegment=SnapCandidate&{visibility:Visibility};
const rank:Record<Visibility,number>={PUBLIC:0,MEMBERS:1,PRIVATE:2};
/** The trails an imported approach may follow: active authored path segments.
 * Segments that a source import made are never followed by another import, so
 * replays converge: two imports can never each adopt the other's copy while
 * withdrawing their own. Editors may share imported segments explicitly. */
export function reusablePathSegments(states:ReadonlyMap<string,RecordState>):ReusableSegment[]{
  const result:ReusableSegment[]=[];
  for(const state of states.values()){const r=state.record;
    if(r.kind!=='PATH_SEGMENT'||r.stage==='ARCHIVED'||!r.line||state.contributions.length)continue;
    result.push({id:r.id,coordinates:r.line.coordinates,visibility:r.visibility});
  }
  return result.sort((a,b)=>a.id.localeCompare(b.id));
}

/** Access is stated about a sector. Each complete approach keeps that one
 * owner, and each source observation retains its own identity. Approaches and
 * parking live beside the sector, under its area or region. An imported line
 * follows existing authored trails within the snap radius, as the editor's
 * Follow paths flow does, and only its trail-less stretches become new segments.
 * Those stretches are routed over the current OSM approach network with the
 * editor's own rules (`routeApproachLine`): vertices within the snap distance
 * of a mapped path become Follow sections bound to the network release, the
 * rest stays Free, exactly as a manually drawn segment is stored. Without a
 * network (unconfigured, unreachable, no coverage) a stretch stays a free line
 * and the next replay routes it.
 * Similar parking names or lines are not sufficient evidence to merge
 * independently stated objects; explicit editor links can share parking and
 * segments afterwards. */
export function sourceAccessContributions(input:{key:string;sourceId:string;subjectId:string;sectorId:string;parentId:string|null;
  visibility:Visibility;rows:readonly CurrentSourceFact[];identity:(key:string)=>string;
  segments?:readonly ReusableSegment[];snapRadiusMetres?:number;network?:ImportApproachRouter}){
  const result:{id:string;contribution:Contribution;aliases:string[]}[]=[];
  const candidates=(input.segments??[]).filter(s=>rank[s.visibility]<=rank[input.visibility]);
  const radius=input.snapRadiusMetres??DEFAULT_APPROACH_SNAP_RADIUS_METRES;
  /** A new stretch routed over the OSM network the way the editor routes a drawing. Only a stretch
   * that actually follows a mapped path retains sections; the plain line is otherwise unchanged. */
  const routed=(line:ApproachCoordinate[])=>{
    const sections=input.network?.route(line,radius);
    if(!sections||!sections.some(s=>s.mode==='FOLLOW'))return undefined;
    const coordinates=joinApproachCoordinates(sections.map(s=>s.coordinates));
    return coordinates.length<=65_536?{sections,coordinates}:undefined;
  };
  for(const {fact,sequence} of input.rows){
    if(fact.operation!=='upsert'||!['served_by_parking','approach_route'].includes(fact.field))continue;
    const key=(role:string)=>'source_access:'+canonicalHash([input.key,fact.observationId,role]);
    const fields=(kind:'PARKING'|'APPROACH'|'PATH_SEGMENT',name:string)=>({...emptySourceFields(kind,name),
      visibility:input.visibility,stage:'DEVELOPMENT_ADVANCED' as const,sources:[{sourceId:input.sourceId,subjectId:input.subjectId}]});
    const put=(role:string,value:ReturnType<typeof fields>)=>{
      const alias=key(role),id=input.identity(alias);
      result.push({id,contribution:{key:alias,revision:sequence,withdrawn:false,fields:value,claimIds:[fact.revisionId]},aliases:[alias]});
      return id;
    };
    const parking=(claim:z.infer<typeof ParkingClaimSchema>)=>{
      const value=fields('PARKING',claim.name);value.description=claim.where??'';value.sectorIds=[input.sectorId];value.parentId=input.parentId;
      value.spatial.point=claim.point?{type:'Point',coordinates:claim.point}:null;
      value.spatial.precision=claim.point?'APPROXIMATE':'UNKNOWN';
      return put('parking',value);
    };
    if(fact.field==='served_by_parking')parking(ServedByParkingClaimSchema.parse(fact.value).parking);
    else{
      const claim=ApproachClaimSchema.parse(fact.value),value=fields('APPROACH',claim.name??'Approach');
      value.parentId=input.parentId;value.sectorId=input.sectorId;value.description=claim.directions??'';
      value.sourceAccess={minutes:claim.minutes,metres:claim.metres,lineOrigin:claim.lineOrigin};
      value.parkingId=claim.parking?parking(claim.parking):null;
      if(claim.line){
        let made=0;
        value.segmentIds=snapLineToSegments(claim.line.coordinates,candidates,radius).map(part=>{
          if(part.kind==='EXISTING')return part.segmentId;
          // The first new stretch keeps the identity an unsnapped import always had.
          const segment=fields('PATH_SEGMENT',claim.name??'Approach segment'),network=routed(part.coordinates);
          segment.line={type:'LineString',coordinates:network?network.coordinates:part.coordinates};
          if(network)segment.pathSections=network.sections;
          return put(made++?`segment:${made-1}`:'segment',segment);
        });
      }
      if(claim.steepnessStars)value.characteristics.push({key:'APPROACH_STEEPNESS',valueSchemaVersion:1,value:{stars:claim.steepnessStars}});
      if(claim.safetyStars)value.characteristics.push({key:'APPROACH_SAFETY',valueSchemaVersion:1,value:{stars:claim.safetyStars}});
      put('approach',value);
    }
  }
  return result;
}
