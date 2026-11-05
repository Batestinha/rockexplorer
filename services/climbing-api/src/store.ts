import {createHash} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {ClimbingRecordSchema,RecordIdSchema,assertClimbingGraph,type ClimbingRecord,type Visibility} from '../../../dist/climbing/model.js';
import {RecordStateSchema,contribute,editRecord,newHumanRecord,newSourceRecord,canonicalValue,CoreConflict,
  type Contribution,type Edit,type RecordState} from '../../../dist/climbing/record-state.js';
import {learningSupport} from '../../../dist/climbing/learning.js';

export type CoreActor={id:string;decisionId:string};
export type CoreReceipt={record:ClimbingRecord;sequence:string;replayed:boolean};
const digest=(value:unknown)=>createHash('sha256').update(canonicalValue(value)).digest('hex');
export class CoreUnavailable extends Error{}
const visible=`state#>>'{record,visibility}'=ANY($1::text[]) AND state#>>'{record,stage}'<>'ARCHIVED'`;

/** This pool belongs only to the climbing service. Applications never receive
 * its credentials. A write, its aliases, history and acknowledgement commit once. */
export class ClimbingStore{
  constructor(private readonly pool:Pool){}
  async record(id:string,visibilities:readonly Visibility[]):Promise<ClimbingRecord>{
    RecordIdSchema.parse(id);
    const row=(await this.pool.query(`SELECT state->'record' record FROM climbing.records WHERE id=
      coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$2),$2) AND ${visible}`,[visibilities,id])).rows[0];
    if(!row)throw new CoreUnavailable('Record unavailable');return ClimbingRecordSchema.parse(row.record);
  }
  async page(visibilities:readonly Visibility[],after='',limit=250){
    if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid page limit');
    const rows=(await this.pool.query(`SELECT state->'record' record FROM climbing.records
      WHERE ${visible} AND id COLLATE "C">$2 COLLATE "C" ORDER BY id COLLATE "C" LIMIT $3`,[visibilities,after,limit+1])).rows;
    const records=rows.slice(0,limit).map(row=>ClimbingRecordSchema.parse(row.record));
    return {records,next:rows.length>limit?records.at(-1)!.id:null};
  }
  async changes(visibilities:readonly Visibility[],after:string,limit=250){
    if(!/^\d{1,19}$/u.test(after)||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error('Invalid change cursor');
    const rows=(await this.pool.query(`SELECT change.sequence::text,change.record_id,change.revision,change.state,
      current.state#>>'{record,visibility}' current_visibility,current.state#>>'{record,stage}' current_stage
      FROM climbing.changes change JOIN climbing.records current ON current.id=change.record_id
      WHERE change.sequence>$1::bigint ORDER BY change.sequence LIMIT $2`,[after,limit])).rows;
    // Withdrawal events carry only an identity the audience previously saw.
    // Private history is never returned through a public change feed.
    const ids=rows.map(row=>row.record_id as string);
    const previousVisible=new Set((await this.pool.query(`SELECT DISTINCT record_id FROM climbing.changes
      WHERE record_id=ANY($1::text[]) AND sequence<=$2::bigint AND state#>>'{record,visibility}'=ANY($3::text[])`,
      [ids,rows.at(-1)?.sequence??after,visibilities])).rows.map(row=>row.record_id as string));
    const changes=rows.flatMap((row):{sequence:string;id:string;revision:number;record:ClimbingRecord|null;learning:ReturnType<typeof learningSupport>|null}[]=>{
      const state=RecordStateSchema.parse(row.state),record=state.record;
      return visibilities.includes(row.current_visibility)&&row.current_stage!=='ARCHIVED'&&visibilities.includes(record.visibility)&&record.stage!=='ARCHIVED'
        ?[{sequence:row.sequence as string,id:record.id,revision:record.revision,record,learning:learningSupport(record)}]
        :previousVisible.has(record.id)?[{sequence:row.sequence as string,id:record.id,revision:record.revision,record:null,learning:null}]:[];
    });
    return {changes,next:rows.at(-1)?.sequence??after,hasMore:rows.length===limit};
  }
  async create(actor:CoreActor,mutationId:string,record:ClimbingRecord,aliases:string[]=[]){
    return this.mutate(actor,mutationId,{operation:'CREATE',record,aliases},async client=>{
      const parsed=ClimbingRecordSchema.parse(record);
      if(await this.load(client,parsed.id))throw new CoreConflict('DELIVERY_CONFLICT','The identity already exists');
      return {state:newHumanRecord(parsed),operation:'CREATE',aliases};
    });
  }
  async contribution(actor:CoreActor,mutationId:string,id:string,contribution:Contribution,aliases:string[]=[]){
    return this.mutate(actor,mutationId,{operation:'CONTRIBUTE',id,contribution,aliases},async client=>{
      const current=await this.load(client,id);
      return {state:current?contribute(current,contribution):newSourceRecord(id,contribution),
        operation:current?'CONTRIBUTE':'CREATE',aliases,unchanged:current?.contributions.some(c=>canonicalValue(c)===canonicalValue(contribution))??false};
    });
  }
  async edit(actor:CoreActor,id:string,edit:Edit){
    return this.mutate(actor,edit.mutationId,{operation:'EDIT',id,edit},async client=>{
      const current=await this.load(client,id);if(!current)throw new CoreUnavailable('Record unavailable');
      return {state:editRecord(current,edit),operation:'EDIT',aliases:[]};
    });
  }
  private async load(client:PoolClient,id:string):Promise<RecordState|undefined>{
    const row=(await client.query(`SELECT state FROM climbing.records WHERE id=coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$1),$1)`,[id])).rows[0];
    return row?RecordStateSchema.parse(row.state):undefined;
  }
  private async validateReferences(client:PoolClient,record:ClimbingRecord){
    const found=new Map([[record.id,record]]),pending=[record];
    while(pending.length){
      const current=pending.pop()!;
      const ids=[current.parentId,current.sectorId,current.parkingId,...current.segmentIds,...current.sectorIds,...current.media.flatMap(m=>m.problemIds)]
        .filter((id):id is string=>Boolean(id)&&!found.has(id!));
      if(!ids.length)continue;
      const rows=(await client.query("SELECT state->'record' record FROM climbing.records WHERE id=ANY($1::text[])",[ids])).rows;
      for(const row of rows){const related=ClimbingRecordSchema.parse(row.record);if(!found.has(related.id)){found.set(related.id,related);pending.push(related);}}
      if(found.size>50_000)throw Error('Climbing relationship closure exceeds the transaction bound');
    }
    assertClimbingGraph([...found.values()]);
    // Changing the kind of a parent or shared component must also respect its
    // existing dependants, which are not in the forward reference closure.
    const dependants=(await client.query(`SELECT state->'record' record FROM climbing.records
      WHERE id<>$1 AND (state#>>'{record,parentId}'=$1 OR state#>>'{record,parkingId}'=$1
        OR state#>'{record,sectorIds}' ? $1 OR state#>'{record,segmentIds}' ? $1)`,[record.id])).rows;
    for(const row of dependants){const dependant=ClimbingRecordSchema.parse(row.record);
      if(dependant.parentId===record.id){const parents:Record<string,string[]>={AREA:['REGION'],SECTOR:['AREA'],BOULDER:['SECTOR'],LOW_CLIFF:['SECTOR'],PROBLEM:['BOULDER','LOW_CLIFF','SECTOR'],APPROACH:['SECTOR']};
        if(!(parents[dependant.kind]??['REGION']).includes(record.kind))throw Error('A kind change would invalidate existing children');}
      if(dependant.parkingId===record.id&&record.kind!=='PARKING'||dependant.sectorIds.includes(record.id)&&record.kind!=='SECTOR'||
        dependant.segmentIds.includes(record.id)&&record.kind!=='PATH_SEGMENT')throw Error('A kind change would invalidate existing access');
      // Revalidate every complete path using a changed shared segment.
      if(dependant.segmentIds.includes(record.id)){
        const segmentRows=(await client.query("SELECT state->'record' record FROM climbing.records WHERE id=ANY($1::text[])",[dependant.segmentIds])).rows;
        const segments=new Map(segmentRows.map(s=>{const segment=ClimbingRecordSchema.parse(s.record);return [segment.id,segment];}));segments.set(record.id,record);
        let end:[number,number]|undefined;
        for(const id of dependant.segmentIds){const points=segments.get(id)!.line!.coordinates;
          if(end&&(end[0]!==points[0]![0]||end[1]!==points[0]![1]))throw Error('A segment edit would disconnect a complete approach');end=points.at(-1)!;}
      }
    }
  }
  private async mutate(actor:CoreActor,mutationId:string,request:unknown,
    action:(client:PoolClient)=>Promise<{state:RecordState;operation:string;aliases:string[];unchanged?:boolean}>):Promise<CoreReceipt>{
    const client=await this.pool.connect(),sha=digest(request);
    try{
      await client.query('BEGIN');await client.query("SET LOCAL statement_timeout='30s'");
      // Serializes relationship changes and alias adoption, including first writes.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))");
      const previous=(await client.query('SELECT request_sha256,response FROM climbing.mutations WHERE actor=$1 AND mutation_id=$2',[actor.id,mutationId])).rows[0];
      if(previous){if(previous.request_sha256!==sha)throw new CoreConflict('DELIVERY_CONFLICT','The mutation identity already describes another request');
        await client.query('COMMIT');return {...previous.response,replayed:true} as CoreReceipt;}
      const {state,operation,aliases,unchanged}=await action(client),record=state.record;
      await this.validateReferences(client,record);
      if(!unchanged)await client.query(`INSERT INTO climbing.records(id,revision,state) VALUES($1,$2,$3)
        ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,state=excluded.state,updated_at=clock_timestamp()`,[record.id,record.revision,JSON.stringify(state)]);
      for(const alias of new Set([record.id,...aliases])){
        RecordIdSchema.parse(alias);
        const owner=(await client.query('SELECT record_id FROM climbing.aliases WHERE alias=$1 UNION SELECT id record_id FROM climbing.records WHERE id=$1',[alias])).rows;
        if(owner.some(row=>row.record_id!==record.id))throw new CoreConflict('DELIVERY_CONFLICT','An existing identity belongs to another record');
        await client.query('INSERT INTO climbing.aliases(alias,record_id) VALUES($1,$2) ON CONFLICT(alias) DO NOTHING',[alias,record.id]);
      }
      const row=unchanged?(await client.query('SELECT sequence::text FROM climbing.changes WHERE record_id=$1 ORDER BY revision DESC LIMIT 1',[record.id])).rows[0]:
        (await client.query(`INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING sequence::text`,[record.id,record.revision,operation,actor.id,actor.decisionId,mutationId,JSON.stringify(state)])).rows[0];
      const response={record,sequence:row.sequence as string,replayed:Boolean(unchanged)};
      await client.query('INSERT INTO climbing.mutations(actor,mutation_id,request_sha256,response) VALUES($1,$2,$3,$4)',[actor.id,mutationId,sha,JSON.stringify(response)]);
      await client.query('COMMIT');return response;
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}finally{client.release();}
  }
}
