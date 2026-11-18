import {randomUUID} from 'node:crypto';
import type {RockSuiteClimbDelivery} from '../../src/climbing/climb-delivery.js';
import {emptySourceFields} from '../../services/climbing-api/src/source-record.js';
export function completeDelivery():RockSuiteClimbDelivery{
 const sourceId=randomUUID(),sourceDocumentId=randomUUID(),sha='a'.repeat(64);
 const records=([['region','REGION',null],['area','AREA','region'],['sector','SECTOR','area'],['rock','BOULDER','sector'],['climb','PROBLEM','sector']] as const)
  .map(([id,kind,parent])=>({id,revision:1,aliases:[id],replaces:[],evidenceIds:[randomUUID()],fields:{...emptySourceFields(kind,id),parentId:parent,sources:[{sourceId,subjectId:randomUUID()}]}}));
 const climb=records.at(-1)!;
 climb.fields.spatial={point:{type:'Point',coordinates:[-9.5,38.8]},footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:30,evidenceIds:climb.evidenceIds};
 climb.fields.media=[{id:'photo',assetId:'photo',kind:'PHOTO',provider:'CATALOG',status:'READY',sha256:sha,revision:1,byteSize:100,mimeType:'image/jpeg',problemIds:[]}];
 climb.fields.climb={schemaVersion:1,sectorId:'sector',areaId:'area',regionId:'region',rockId:'rock',routeId:null,omissions:[],drawings:[{photoId:'photo',photoSha256:sha,points:[{x:.1,y:.8},{x:.7,y:.1}]}]};
 return {schemaVersion:1,contract:'rocksuite.climb-delivery.v1',idempotencyKey:randomUUID(),sourceId,sourceDocumentId,sourceSha256:sha,
  climbId:'climb',revision:1,revisionId:randomUUID(),previousRevisionId:null,operation:'UPSERT',records,
  assembly:{id:randomUUID(),recipe:'synthetic',dependencySha256:sha,completedAt:new Date().toISOString(),assessmentIds:[]},
  approvals:[{requestId:randomUUID(),authorizationId:randomUUID(),payloadSha256:sha,actorId:randomUUID(),kind:'HUMAN'}],sources:[{sourceDocumentId,sha256:sha}],releaseContextIds:[],retireLegacyContext:[]};
}

export function preparedDelivery():RockSuiteClimbDelivery{
 const p=completeDelivery();p.schemaVersion=2;p.contract='rocksuite.source-contribution.v2';p.assembly.rulesVersion=5;p.assembly.recipe='rocksuite-climb-assembly-v5';
 const climb=p.records.at(-1)!,rock=p.records.find(r=>r.id==='rock')!;
 climb.fields.parentId=rock.id;climb.fields.climb!.ownership='ROCK';
 rock.fields.rock={schemaVersion:1,locationHint:{description:'The rock on the Cabo path',evidenceIds:rock.evidenceIds}};
 rock.fields.spatial={...climb.fields.spatial,evidenceIds:rock.evidenceIds};
 for(const r of p.records.filter(r=>['SECTOR','AREA','REGION'].includes(r.fields.kind))){
  const assessmentId=randomUUID();p.assembly.assessmentIds.push(assessmentId);
  r.fields.container={schemaVersion:1,neighbourEvidenceIds:r.evidenceIds,boundary:{basis:'UNKNOWN',evidenceIds:[]},
   guideMaps:{status:'ABSENT',assessment:{assessmentId,sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,
    evidenceSha256:'c'.repeat(64),reason:'Original pages inspected; no geographical map supplied'}},
   ...(r.fields.kind==='SECTOR'?{access:{complete:false,parkingIds:[],approachIds:[],missing:['parking','approach','parking_connection','sector_border'] as const}}:{})} as typeof r.fields.container;
 }
 const verificationId=randomUUID();p.assembly.assessmentIds.push(verificationId);
 climb.fields.media[0]!.preparation={schemaVersion:1,owner:'ROCKINGEST',recipe:'topo-cleanup-v1',sourceId:p.sourceId,sourceDocumentId:p.sourceDocumentId,
  originalSha256:p.sourceSha256,outputSha256:p.sourceSha256,cleanupId:randomUUID(),verificationId,outcome:'CLEANED',
  sourcePages:[1],
  reason:'Printed ink removed, original rock detail and line registration independently verified',lineMatchingSha256:'d'.repeat(64)};
 return p;
}
