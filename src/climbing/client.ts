import {TrailUpdateSchema,TrailUpdateReceiptSchema} from './guide-access.js';
import {ClimbImportSummarySchema} from './import-summary.js';
import {DiscoveryOriginsRequestSchema,DiscoveryOriginsReceiptSchema} from './discovery-provenance.js';
import {z} from 'zod';
import {ClimbingRecordSchema,RecordIdSchema,type ClimbingRecord} from './model.js';
import {EditSchema,ObserveSchema,MergeSchema,ClimbingCommandBatchSchema,canonicalValue,type Edit,type Observe,type Merge,type ClimbingCommandBatch} from './record-state.js';
import {learningSupport} from './learning.js';
import {ClimbingExplorerQuerySchema,ClimbingExplorerPageSchema,ClimbingExplorerItemSchema,ClimbingExplorerSnapshotSchema,ClimbingExplorerExportPageSchema,ClimbingExplorerResolutionSchema} from './explorer.js';
import {ClimbingEvidenceSchema} from './evidence.js';
import {ClimbingReplicaSchema,CommunityReplicaV2Schema,type ClimbingReplicaConsumer} from './replica.js';
import {MediaAttachSchema,ClimbingMediaDownloadSchema,type MediaAttach} from './media.js';
import {FieldEditSchema,type FieldEdit} from './fields.js';
import {ClimbingEditorBrowseQuerySchema,ClimbingEditorBrowsePageSchema} from './editor-browse.js';
import {ClimbingEditorPlacesQuerySchema,ClimbingEditorPlacesPageSchema,ClimbingEditorPlaceDetailSchema,ClimbingEditorPlaceListSchema,ClimbingEditorWorkspaceSchema} from './editor-places.js';
import {GroupingPolicySchema,GroupingPreviewRequestSchema,GroupingPreviewSchema,GroupingApplySchema,GroupingReceiptSchema} from './grouping.js';
import {ParentCandidatesQuerySchema,ParentCandidatesSchema} from './parent-candidates.js';
import {ClimbingSourceReviewSchema} from './source-review.js';
import {AccessCommandSchema,type AccessCommand} from './access-command.js';
import {ApproachMutationResponseV3Schema} from './access-v3.js';
import {ClimbingSharingSchema} from './sharing.js';
import {CommunityVoteEventV1Schema,ConsensusHistoryEventV1Schema} from './ratings.js';

const Sequence=z.string().regex(/^\d{1,19}$/u);
const Receipt=z.object({record:ClimbingRecordSchema,sequence:Sequence,replayed:z.boolean()}).strict();
const BatchReceipt=z.object({records:z.array(ClimbingRecordSchema).min(1).max(101),sequence:Sequence,replayed:z.boolean()}).strict();
const Page=z.object({records:z.array(ClimbingRecordSchema).max(250),next:RecordIdSchema.nullable()}).strict();
const Change=z.object({sequence:Sequence,id:RecordIdSchema,revision:z.number().int().nonnegative().safe(),
  record:ClimbingRecordSchema.nullable(),learning:z.unknown()}).strict().superRefine((change,ctx)=>{
  if(change.record&&(change.record.id!==change.id||change.record.revision!==change.revision)||
    canonicalValue(change.learning)!==canonicalValue(change.record?learningSupport(change.record):null))
    ctx.addIssue({code:'custom',message:'A change must describe its authorized current record'});
}).transform(change=>({...change,learning:change.record?learningSupport(change.record):null}));
const Changes=z.object({changes:z.array(Change).max(250),next:Sequence,hasMore:z.boolean()}).strict();
export class ClimbingTransportError extends Error{
  constructor(readonly status:number,readonly code:string){super(code);}
}

/** One transport for both applications. The credential is the original human
 * credential encoded by the application; it is never an asserted actor or a
 * locally calculated grant. Platform validates it on every core operation. */
export class ClimbingClient{
  importSummary(credential:string,sourceId?:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/import-summary'+(sourceId?'?sourceId='+z.string().uuid().parse(sourceId):''),ClimbImportSummarySchema,undefined,signal);
  }

  sharing(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/editor/sharing/'+encodeURIComponent(RecordIdSchema.parse(id)),ClimbingSharingSchema,undefined,signal);
  }
  async guideOriginal(credential:string,id:string,documentId:string,sha256:string,range?:string){
    if(!/^[A-Za-z0-9_-]{1,32768}$/u.test(credential))throw new ClimbingTransportError(401,'authorization_required');
    const query=new URLSearchParams({id:RecordIdSchema.parse(id),documentId:z.string().uuid().parse(documentId),
      sha256:z.string().regex(/^[a-f0-9]{64}$/u).parse(sha256)});
    const response=await this.transport(this.origin+'/v1/climbing/explorer/guide-original?'+query,{redirect:'error',cache:'no-store',
      headers:{authorization:'Bearer '+this.token,'x-topomare-climbing-credential':credential,...(range?{range}:{})}});
    if(![200,206,416].includes(response.status)){
      await response.body?.cancel();
      throw new ClimbingTransportError([400,401,403,404].includes(response.status)?response.status:503,'guide_original_unavailable');
    }
    const headers=new Headers({'cache-control':'private, no-store','x-content-type-options':'nosniff',
      'cross-origin-resource-policy':'same-origin','content-security-policy':"sandbox; default-src 'none'"});
    for(const key of ['content-length','content-type','content-range','accept-ranges','content-disposition','x-content-sha256']){
      const value=response.headers.get(key);if(value)headers.set(key,value);
    }
    return new Response(response.body,{status:response.status,headers});
  }
  private readonly origin:string;
  constructor(origin:string,private readonly token:string,private readonly transport:typeof fetch=fetch){
    const url=new URL(origin);
    if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
      !/^[A-Za-z0-9_-]{43}$/u.test(token))throw Error('Invalid climbing service configuration');
    this.origin=url.origin;
  }
  private async request<T>(credential:string|undefined,method:'GET'|'POST'|'PATCH',path:string,schema:z.ZodType<T,z.ZodTypeDef,unknown>,body?:unknown,signal?:AbortSignal):Promise<T>{
    if(credential===undefined?!(method==='GET'&&/^\/internal\/v[12]\/climbing\/replica(?:\?|$)/u.test(path)||method==='POST'&&['/internal/v1/climbing/discovery-origins','/internal/v1/climbing/community-votes','/internal/v1/climbing/trail-sections'].includes(path)):!/^[A-Za-z0-9_-]{1,32768}$/u.test(credential))
      throw new ClimbingTransportError(401,'authorization_required');
    const controller=new AbortController(),abort=()=>controller.abort();
    // Owner transactions allow a bounded 30-second database operation. A client
    // must not report failure at 15 seconds while that same command commits.
    // Keep room for authorization and connection admission; caller aborts win.
    const timer=setTimeout(abort,method==='GET'?30000:60000);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
    try{
      const response=await this.transport(this.origin+path,{method,redirect:'error',cache:'no-store',signal:controller.signal,
        headers:{authorization:'Bearer '+this.token,...(credential?{'x-topomare-climbing-credential':credential}:{}),accept:'application/json',
          ...(path.startsWith('/v1/climbing/explorer/detail?')?{'x-rocksuite-guide-revisions':'1'}:{}),
          ...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
      if(!response.ok){
        await response.body?.cancel();
        const status=[400,401,403,404,409,413,422].includes(response.status)?response.status:503;
        throw new ClimbingTransportError(status,status===409?'climbing_conflict':status===503?'climbing_unavailable':'climbing_request_rejected');
      }
      if(!response.headers.get('content-type')?.toLowerCase().startsWith('application/json'))throw new Error('Unexpected response type');
      const maximum=32*1024*1024,reader=response.body?.getReader();if(!reader)throw Error('Missing climbing response');
      const chunks:Uint8Array[]=[];let size=0;
      try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;
        if(size>maximum)throw Error('Climbing response exceeds bound');chunks.push(next.value);}}
      finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
      return schema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
    }catch(error){
      if(error instanceof ClimbingTransportError)throw error;
      if(signal?.aborted)throw error;
      throw new ClimbingTransportError(503,'climbing_unavailable');
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  updateTrailSections(input:unknown,signal?:AbortSignal){return this.request(undefined,'POST','/internal/v1/climbing/trail-sections',TrailUpdateReceiptSchema,TrailUpdateSchema.parse(input),signal);}
  attachDiscoveryOrigins(input:unknown,signal?:AbortSignal){return this.request(undefined,'POST','/internal/v1/climbing/discovery-origins',DiscoveryOriginsReceiptSchema,DiscoveryOriginsRequestSchema.parse(input),signal);}
  communityVote(input:unknown,signal?:AbortSignal){
    const event=z.union([CommunityVoteEventV1Schema,ConsensusHistoryEventV1Schema]).parse(input);
    return this.request(undefined,'POST','/internal/v1/climbing/community-votes',z.object({
      contract:z.literal('rocksuite.community-vote-receipt.v1'),eventId:z.literal(event.eventId),climbId:RecordIdSchema,
      revision:z.number().int().positive().safe(),replayed:z.boolean()}).strict(),event,signal);
  }
  async replica(consumer:ClimbingReplicaConsumer,input:{after?:string;limit?:number}={},signal?:AbortSignal){
    const query=z.object({after:Sequence.default('0'),limit:z.number().int().min(1).max(250).default(100)}).strict().parse(input);
    const value=await this.request(undefined,'GET','/internal/v1/climbing/replica?'+new URLSearchParams({after:query.after,limit:String(query.limit)}),ClimbingReplicaSchema,undefined,signal);
    if(value.consumer!==consumer||BigInt(value.through)<BigInt(query.after)||
      (value.hasMore||value.entries.length>0)&&value.through===query.after)
      throw new ClimbingTransportError(503,'climbing_replica_mismatch');return value;
  }
  async communityReplica(input:{after?:string;limit?:number}={},signal?:AbortSignal){
    const query=z.object({after:Sequence.default('0'),limit:z.number().int().min(1).max(250).default(100)}).strict().parse(input);
    const value=await this.request(undefined,'GET','/internal/v2/climbing/replica?'+new URLSearchParams({after:query.after,limit:String(query.limit)}),CommunityReplicaV2Schema,undefined,signal);
    if(BigInt(value.through)<BigInt(query.after)||(value.hasMore||value.entries.length>0)&&value.through===query.after)
      throw new ClimbingTransportError(503,'climbing_replica_mismatch');return value;
  }
  explorerPage(credential:string,query:unknown={},signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/explorer?'+this.explorerQuery(query),ClimbingExplorerPageSchema,undefined,signal);
  }
  /** The editor's active index: pending records are included, archived records are not. */
  editorExplorerPage(credential:string,query:unknown={},signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/editor/explorer?'+this.explorerQuery(query),ClimbingExplorerPageSchema,undefined,signal);
  }
  editorBrowse(credential:string,raw:unknown={},signal?:AbortSignal){
    const query=ClimbingEditorBrowseQuerySchema.parse(raw),parameters=new URLSearchParams();
    for(const [key,value] of Object.entries(query))if(value!==undefined)
      parameters.set(key,key==='characteristicFilters'?JSON.stringify(value):String(value));
    return this.request(credential,'GET','/v1/climbing/editor/browse?'+parameters,ClimbingEditorBrowsePageSchema,undefined,signal);
  }
  editorPlaces(credential:string,raw:unknown={},signal?:AbortSignal){
    const query=ClimbingEditorPlacesQuerySchema.parse(raw),parameters=new URLSearchParams();
    for(const [key,value] of Object.entries(query))if(value!==undefined)
      parameters.set(key,key==='characteristicFilters'?JSON.stringify(value):String(value));
    return this.request(credential,'GET','/v1/climbing/editor/places?'+parameters,ClimbingEditorPlacesPageSchema,undefined,signal);
  }
  editorWorkspace(credential:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/editor/workspace',ClimbingEditorWorkspaceSchema,undefined,signal);
  }
  access(credential:string,command:AccessCommand,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/access/commands',ApproachMutationResponseV3Schema,AccessCommandSchema.parse(command),signal);
  }
  async editorPlace(credential:string,id:string,signal?:AbortSignal){
    const result=await this.request(credential,'GET','/v1/climbing/editor/place?'+new URLSearchParams({id:RecordIdSchema.parse(id)}),
      ClimbingEditorPlaceDetailSchema,undefined,signal);
    if(result.requestedId!==id)throw new ClimbingTransportError(503,'climbing_unavailable');return result;
  }
  parentCandidates(credential:string,raw:unknown,signal?:AbortSignal){
    const query=ParentCandidatesQuerySchema.parse(raw),parameters=new URLSearchParams();
    for(const [key,value] of Object.entries(query))if(value!==undefined)parameters.set(key,String(value));
    return this.request(credential,'GET','/v1/climbing/editor/parent-candidates?'+parameters,ParentCandidatesSchema,undefined,signal);
  }
  sourceReview(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/editor/source?'+new URLSearchParams({id:RecordIdSchema.parse(id)}),ClimbingSourceReviewSchema,undefined,signal);
  }
  editorPlaceList(credential:string,raw:unknown,signal?:AbortSignal){
    const query=ClimbingEditorPlacesQuerySchema.parse(raw),parameters=new URLSearchParams();
    for(const [key,value] of Object.entries(query))if(value!==undefined)
      parameters.set(key,key==='characteristicFilters'?JSON.stringify(value):String(value));
    return this.request(credential,'GET','/v1/climbing/editor/place-list?'+parameters,ClimbingEditorPlaceListSchema,undefined,signal);
  }
  explorerDetail(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/explorer/detail?'+new URLSearchParams({id:RecordIdSchema.parse(id)}),ClimbingExplorerItemSchema,undefined,signal);
  }
  explorerSnapshot(credential:string,query:unknown={},signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/explorer/snapshot?'+this.explorerQuery(query),ClimbingExplorerSnapshotSchema,undefined,signal);
  }
  explorerExportPage(credential:string,query:unknown={},signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/explorer/export?'+this.explorerQuery(query),ClimbingExplorerExportPageSchema,undefined,signal);
  }
  aliases(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/explorer/aliases?'+new URLSearchParams({id:RecordIdSchema.parse(id)}),
      z.object({id:RecordIdSchema,aliases:z.array(RecordIdSchema).max(250000)}).strict(),undefined,signal);
  }
  media(credential:string,sha256:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/media/'+z.string().regex(/^[a-f0-9]{64}$/u).parse(sha256),ClimbingMediaDownloadSchema,undefined,signal);
  }
  field(credential:string,id:string,edit:FieldEdit,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id))+'/fields',Receipt,FieldEditSchema.parse(edit),signal);
  }
  async resolve(credential:string,raw:readonly string[],signal?:AbortSignal){
    const ids=[...new Set(z.array(RecordIdSchema).max(1000).parse(raw))],results:z.infer<typeof ClimbingExplorerResolutionSchema>['items']=[];
    const path=(values:string[])=>'/v1/climbing/explorer/resolve?'+new URLSearchParams({ids:JSON.stringify(values)});
    for(let offset=0;offset<ids.length;){
      const batch:string[]=[];
      while(offset<ids.length&&batch.length<40&&path([...batch,ids[offset]!]).length<=16000)batch.push(ids[offset++]!);
      if(!batch.length)throw new ClimbingTransportError(400,'climbing_reference_too_long');
      const response=await this.request(credential,'GET',path(batch),ClimbingExplorerResolutionSchema,undefined,signal);
      if(response.items.length!==batch.length||response.items.some((item,i)=>item.id!==batch[i]))throw new ClimbingTransportError(503,'climbing_unavailable');
      results.push(...response.items);
    }
    return results;
  }
  private explorerQuery(query:unknown){
    return new URLSearchParams(Object.entries(ClimbingExplorerQuerySchema.parse(query)).filter(([,value])=>value!==undefined).map(([key,value])=>[key,String(value)]));
  }
  record(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id)),ClimbingRecordSchema,undefined,signal);
  }
  evidence(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id))+'/evidence',ClimbingEvidenceSchema,undefined,signal);
  }
  editorRecord(credential:string,id:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id))+'?includeArchived=true',ClimbingRecordSchema,undefined,signal);
  }
  page(credential:string,input:{after?:string;limit?:number;includeArchived?:boolean}={},signal?:AbortSignal){
    const query=z.object({after:RecordIdSchema.optional(),limit:z.number().int().min(1).max(250).default(100),includeArchived:z.boolean().default(false)}).strict().parse(input);
    const params=new URLSearchParams({limit:String(query.limit)});if(query.after)params.set('after',query.after);
    if(query.includeArchived)params.set('includeArchived','true');
    return this.request(credential,'GET','/v1/climbing/records?'+params,Page,undefined,signal);
  }
  changes(credential:string,input:{after?:string;limit?:number}={},signal?:AbortSignal){
    const query=z.object({after:Sequence.default('0'),limit:z.number().int().min(1).max(250).default(100)}).strict().parse(input);
    return this.request(credential,'GET','/v1/climbing/changes?'+new URLSearchParams({after:query.after,limit:String(query.limit)}),Changes,undefined,signal);
  }
  create(credential:string,mutationId:string,record:ClimbingRecord,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/records',Receipt,
      {mutationId:z.string().uuid().parse(mutationId),record:ClimbingRecordSchema.parse(record)},signal);
  }
  edit(credential:string,id:string,edit:Edit,signal?:AbortSignal){
    return this.request(credential,'PATCH','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id)),Receipt,EditSchema.parse(edit),signal);
  }
  observe(credential:string,id:string,observation:Observe,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id))+'/observations',Receipt,ObserveSchema.parse(observation),signal);
  }
  attachMedia(credential:string,id:string,media:MediaAttach,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/records/'+encodeURIComponent(RecordIdSchema.parse(id))+'/media',Receipt,MediaAttachSchema.parse(media),signal);
  }
  merge(credential:string,merge:Merge,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/merges',Receipt,MergeSchema.parse(merge),signal);
  }
  batch(credential:string,batch:ClimbingCommandBatch,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/commands',BatchReceipt,{contract:'rocksuite.editor-command.v2',command:ClimbingCommandBatchSchema.parse(batch)},signal);
  }
  groupingPolicy(credential:string,signal?:AbortSignal){
    return this.request(credential,'GET','/v1/climbing/grouping-policy',GroupingPolicySchema,undefined,signal);
  }
  previewGrouping(credential:string,input:z.input<typeof GroupingPreviewRequestSchema>,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/grouping-policy/preview',GroupingPreviewSchema,GroupingPreviewRequestSchema.parse(input),signal);
  }
  applyGrouping(credential:string,input:z.input<typeof GroupingApplySchema>,signal?:AbortSignal){
    return this.request(credential,'POST','/v1/climbing/grouping-policy',GroupingReceiptSchema,GroupingApplySchema.parse(input),signal);
  }
}
