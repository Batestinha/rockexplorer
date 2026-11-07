import {ApproachClaimSchema,ServedByParkingClaimSchema,type ParkingClaimSchema} from '../../../dist/climbing/source-claims.js';
import type {Visibility} from '../../../dist/climbing/model.js';
import type {Contribution} from '../../../dist/climbing/record-state.js';
import type {z} from 'zod';
import {emptySourceFields,type CurrentSourceFact} from './source-record.js';
import {canonicalHash} from './canonical-hash.js';

/** Access is stated about a sector. Each complete approach keeps that one
 * owner, and each source observation retains its own identity. Similar parking
 * names or lines are not sufficient evidence to merge independently stated
 * objects; explicit editor links can share parking and segments afterwards. */
export function sourceAccessContributions(input:{key:string;sourceId:string;subjectId:string;sectorId:string;
  visibility:Visibility;rows:readonly CurrentSourceFact[];identity:(key:string)=>string}){
  const result:{id:string;contribution:Contribution;aliases:string[]}[]=[];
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
      const value=fields('PARKING',claim.name);value.description=claim.where??'';value.sectorIds=[input.sectorId];
      value.spatial.point=claim.point?{type:'Point',coordinates:claim.point}:null;
      value.spatial.precision=claim.point?'APPROXIMATE':'UNKNOWN';
      return put('parking',value);
    };
    if(fact.field==='served_by_parking')parking(ServedByParkingClaimSchema.parse(fact.value).parking);
    else{
      const claim=ApproachClaimSchema.parse(fact.value),value=fields('APPROACH',claim.name??'Approach');
      value.parentId=input.sectorId;value.sectorId=input.sectorId;value.description=claim.directions??'';
      value.sourceAccess={minutes:claim.minutes,metres:claim.metres,lineOrigin:claim.lineOrigin};
      value.parkingId=claim.parking?parking(claim.parking):null;
      if(claim.line){const segment=fields('PATH_SEGMENT',claim.name??'Approach segment');segment.line=claim.line;
        value.segmentIds=[put('segment',segment)];}
      if(claim.steepnessStars)value.characteristics.push({key:'APPROACH_STEEPNESS',valueSchemaVersion:1,value:{stars:claim.steepnessStars}});
      if(claim.safetyStars)value.characteristics.push({key:'APPROACH_SAFETY',valueSchemaVersion:1,value:{stars:claim.safetyStars}});
      put('approach',value);
    }
  }
  return result;
}
