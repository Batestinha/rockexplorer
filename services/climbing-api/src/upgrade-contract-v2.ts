import type {Pool} from 'pg';
import {canonicalHash} from './canonical-hash.js';
import {RecordStateSchema,canonicalValue,resolveRecordState,type RecordState} from '../../../dist/climbing/record-state.js';
import {aggregateVotes,CommunityVoteEventV1Schema,emptyRatingAuthority} from '../../../dist/climbing/ratings.js';
import {assertClimbingGraph} from '../../../dist/climbing/model.js';
import {completePhysicalHierarchy} from '../../../dist/climbing/automatic-hierarchy.js';
import {verifiedStartingGrades,type CreationRequests} from './legacy-starting-grades.js';

/** Rebuild active interpretations without rewriting retained evidence. A missing
 * creation record is unknown, never permission to adopt a later manual override.
 * Preview and apply bind the same owner epoch and proposed state digest. */
export async function upgradeContractV2(pool:Pool,mutationId:string,expectedSha?:string,requests:CreationRequests=[]){
  const db=await pool.connect();
  try{
    await db.query('BEGIN');await db.query("SET LOCAL statement_timeout='60s'");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
    const prior=(await db.query("SELECT request_sha256,request,response FROM climbing.mutations WHERE actor='service:contract-v2' AND mutation_id=$1",[mutationId])).rows[0];
    const proofDigest=canonicalHash([...requests].sort((a,b)=>a.recordId.localeCompare(b.recordId)));
    if(prior){
      if((expectedSha&&expectedSha!==prior.request_sha256)||(requests.length&&proofDigest!==prior.request.creationEvidenceSha256))throw Error('Contract upgrade replay changed');
      await db.query('COMMIT');return {...prior.response,replayed:true};
    }
    const rows=(await db.query(`SELECT r.id,r.state,(SELECT c.state#>'{record,grade}' FROM climbing.changes c
      WHERE c.record_id=r.id AND c.operation='CREATE' AND c.actor~*'^[0-9a-f-]{36}$' ORDER BY c.revision LIMIT 1) creation_grade
      FROM climbing.records r ORDER BY r.id LIMIT 50001`)).rows;
    if(rows.length>50000)throw Error('Contract rebuild exceeds its graph bound');
    const states=new Map<string,RecordState>(rows.map(row=>[row.id,RecordStateSchema.parse(row.state)]));
    const creation=await verifiedStartingGrades(db,requests);
    for(const id of creation.keys()){
      const state=states.get(id);
      if(!state?.createdByHuman||state.record.kind!=='PROBLEM'||state.record.stage==='ARCHIVED'||state.contributions.some(c=>!c.withdrawn))
        throw Error('Legacy creation proof is outside its active RockDev climb: '+id);
    }
    const aliases=new Map<string,string>((await db.query('SELECT alias,record_id FROM climbing.aliases LIMIT 250001')).rows.map(row=>[row.alias,row.record_id]));
    if(aliases.size>250000)throw Error('Contract rebuild exceeds its identity bound');
    const rawVotes=(await db.query(`SELECT DISTINCT ON(climb_id,voter_id) event FROM climbing.community_vote_events
      ORDER BY climb_id,voter_id,revision DESC LIMIT 100001`)).rows;
    if(rawVotes.length>100000)throw Error('Contract rebuild exceeds its vote bound');
    const votes=new Map<string,ReturnType<typeof CommunityVoteEventV1Schema.parse>[]>();
    for(const row of rawVotes){const event=CommunityVoteEventV1Schema.parse(row.event),id=aliases.get(event.climbId)??event.climbId;
      const list=votes.get(id)??[];list.push(event);votes.set(id,list);}
    const histories=new Map<string,{grade:boolean;quality:boolean}>();
    for(const row of (await db.query('SELECT climb_id,event FROM climbing.consensus_history_events')).rows){
      const id=aliases.get(row.climb_id)??row.climb_id,old=histories.get(id);
      histories.set(id,{grade:Boolean(old?.grade||row.event.gradeEverEstablished),quality:Boolean(old?.quality||row.event.qualityEverEstablished)});
    }
    const proposed=new Map(states),missingCreationGradeIds:string[]=[];
    for(const row of rows){const before=states.get(row.id)!;let state={...before};
      if(state.record.stage==='ARCHIVED')continue;
      if(['PROBLEM','ROUTE','PITCH'].includes(state.record.kind)){
        if(state.createdByHuman&&state.startingGrade===undefined){
          const proof=creation.get(row.id);
          if(proof&&row.creation_grade&&canonicalValue(proof.grade)!==canonicalValue(row.creation_grade))throw Error('Conflicting creation grades for '+row.id);
          state.startingGrade=row.creation_grade??proof?.grade??null;
          if(!row.creation_grade&&!proof&&state.record.grade)missingCreationGradeIds.push(row.id);
        }
        const previous=state.ratingAuthority??emptyRatingAuthority(),history=histories.get(row.id);
        state.ratingAuthority=aggregateVotes(votes.get(row.id)??[],state.record.kind==='PROBLEM'?'FONT':'FRENCH',{
          ...previous,gradeEverEstablished:previous.gradeEverEstablished||Boolean(history?.grade),qualityEverEstablished:previous.qualityEverEstablished||Boolean(history?.quality)});
      }
      state={...state,record:{...resolveRecordState(state),revision:before.record.revision}};proposed.set(row.id,state);
    }
    const identity=(kind:string,parts:readonly string[])=>{const h=canonicalHash(['rocksuite-hierarchy-v2',kind,...parts]);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
    for(const [id,state] of completePhysicalHierarchy(proposed,identity))proposed.set(id,state);
    assertClimbingGraph([...proposed.values()].map(s=>s.record));
    const changed=[...proposed].filter(([id,state])=>canonicalValue(state)!==canonicalValue(states.get(id)));
    const sha256=canonicalHash({states:[...states],changed,creationEvidenceSha256:proofDigest}),summary={contract:'rocksuite.contract-upgrade.v2',sha256,
      changed:changed.length,missingCreationGrades:missingCreationGradeIds.length,missingCreationGradeIds,verifiedLegacyCreations:creation.size,mutationId,applied:Boolean(expectedSha)};
    if(!expectedSha){await db.query('ROLLBACK');return summary;}
    if(expectedSha!==sha256)throw Error('Contract upgrade preview changed');
    for(const [id,value] of changed){const state={...value,record:{...value.record,revision:(states.get(id)?.record.revision??0)+1}};
      await db.query(`INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET
        revision=excluded.revision,state=excluded.state,updated_at=clock_timestamp()`,[id,state.record.revision,JSON.stringify(state)]);
      await db.query("INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$1) ON CONFLICT DO NOTHING",[id]);
      await db.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
        VALUES($1,$2,'EDIT','service:contract-v2','rocksuite.contract.v2',$3,$4)`,[id,state.record.revision,mutationId,JSON.stringify(state)]);
    }
    await db.query(`INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response,request)
      VALUES('service:contract-v2',$1,$2,$3,$4)`,[mutationId,sha256,JSON.stringify(summary),JSON.stringify({
        contract:'rocksuite.contract-upgrade.v2',expectedSha,creationEvidenceSha256:proofDigest,legacyCreations:Object.fromEntries(creation)})]);
    await db.query('COMMIT');return summary;
  }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
}
