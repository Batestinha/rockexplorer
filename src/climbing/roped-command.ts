import {ClimbingRecordSchema,type ClimbingRecord} from './model.js';
import {emptyRopedClimb,emptyRouteStructure} from './roped-model.js';
/** Private drafts keep their permanent identity as field details are filled in. */
export function ropedCreationRecord(id:string,kind:'CLIFF'|'ROUTE'|'PITCH',parentId:string,name:string):ClimbingRecord{
 return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name,description:'',visibility:'PRIVATE',
  stage:kind==='CLIFF'?'POTENTIAL_UNVISITED':'DEVELOPMENT_STARTED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  grade:null,characteristics:[],sources:[],media:[],establishment:[],sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,
  ...(kind==='CLIFF'?{cliff:{schemaVersion:1,heightMetres:null,aspectDegrees:null,notes:''}}:{roped:emptyRopedClimb()}),
  ...(kind==='ROUTE'?{route:emptyRouteStructure()}:kind==='PITCH'?{pitch:{schemaVersion:1,startBelayId:null,endBelayId:null}}:{})});
}
