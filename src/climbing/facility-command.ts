import {ClimbingRecordSchema,type ClimbingRecord} from './model.js';
import {emptyFacility} from './facility.js';

/** Public venues have their own identity; they need no invented natural sector. */
export function facilityCreationRecord(id:string,name:string):ClimbingRecord{
 return ClimbingRecordSchema.parse({id,revision:1,kind:'CLIMBING_FACILITY',parentId:null,name,description:'',visibility:'PRIVATE',
  stage:'POTENTIAL_UNVISITED',generated:false,facility:emptyFacility(),
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  grade:null,characteristics:[],sources:[],media:[],establishment:[],sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
