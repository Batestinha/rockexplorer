import {durablePass} from './durable-pass.js';
import {z} from 'zod';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {MediaChangesSchema,MediaSnapshotProofSchema,type MediaSnapshotContent} from '../../../dist/climbing/media.js';
import {canonicalHash} from './canonical-hash.js';
import {boundedJson,SourceProofFailure} from './source-proof.js';
import type {ClimbingStore} from './store.js';

type Provider=MediaSnapshotContent['provider'];
type Endpoint={origin:string;token:string};
export class HttpMediaSnapshots{
  constructor(private readonly endpoints:Partial<Record<Provider,Endpoint|undefined>>,private readonly transport:typeof fetch=fetch){
    for(const endpoint of Object.values(endpoints)){
      if(!endpoint)continue;
      const url=new URL(endpoint.origin);
      if(!['http:','https:'].includes(url.protocol)||url.pathname!=='/'||url.search||url.hash||url.username||url.password||
        endpoint.token.length<32||endpoint.token.length>4096||/[\s\x00-\x1f\x7f]/u.test(endpoint.token))throw Error('Invalid media provider');
    }
  }
  providers(){return (Object.keys(this.endpoints) as Provider[]).filter(provider=>this.endpoints[provider]!==undefined);}
  private async request(provider:Provider,path:string,body?:unknown,timeout=10000){
    const endpoint=this.endpoints[provider];if(!endpoint)throw new SourceProofFailure();
    const signal=AbortSignal.timeout(timeout);
    return boundedJson(await this.transport(endpoint.origin+'/v1/providers/rockdb-explorer/'+path,{
      method:body?'POST':'GET',redirect:'error',signal,headers:{authorization:'Bearer '+endpoint.token,'content-type':'application/json','cache-control':'no-store'},
      ...(body?{body:JSON.stringify(body)}:{})}),4*1024*1024,signal);
  }
  async originalPhotos(ids:string[]){
    const photos=new Map<string,string>(),uuid=z.string().uuid();
    const requested=[...new Set(ids.filter(id=>uuid.safeParse(id).success))].sort();
    const schema=z.object({requestId:uuid,photos:z.array(z.object({id:uuid,sha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict()).max(4096)}).strict();
    for(let i=0;i<requested.length;i+=4096){
      const batch=requested.slice(i,i+4096),requestId=randomUUID(),allowed=new Set(batch);
      const proof=schema.parse(await this.request('ROCKDEV','original-photos',{requestId,ids:batch},2000));
      if(proof.requestId!==requestId)throw new SourceProofFailure();
      for(const row of proof.photos){
        if(!allowed.has(row.id)||photos.has(row.id))throw new SourceProofFailure();
        photos.set(row.id,row.sha256);
      }
    }
    return photos;
  }
  async changes(provider:Provider,after:string){
    if(!/^\d{1,19}$/u.test(after))throw Error('Invalid media cursor');
    const result=MediaChangesSchema.parse(await this.request(provider,'climbing-media-changes?after='+after+'&limit=20'));
    let previous=BigInt(after);
    for(const entry of result.entries){if(BigInt(entry.sequence)<=previous)throw new SourceProofFailure();previous=BigInt(entry.sequence);}
    if(BigInt(result.through)!==previous||result.hasMore&&!result.entries.length)throw new SourceProofFailure();
    return result;
  }
  async snapshot(provider:Provider,placeId:string){
    const requestId=randomUUID(),proof=MediaSnapshotProofSchema.parse(await this.request(provider,'climbing-media-snapshot',{requestId,placeId}));
    const {proofSha256,...unsigned}=proof,now=Date.now(),issued=Date.parse(proof.issuedAt),expires=Date.parse(proof.expiresAt);
    if(proof.requestId!==requestId||proof.content.provider!==provider||proof.content.placeId!==placeId||canonicalHash(unsigned)!==proofSha256||
      issued>now+30000||issued<now-120000||expires<=now||expires<=issued||expires-issued>120000)throw new SourceProofFailure();
    return proof;
  }
}

export class MediaSynchronization{
  /** A provider that fails waits on its own (5 s doubling to 5 min): one unreachable provider, such as one configured
   * before its endpoints are live, never slows the others. */
  private readonly retry=new Map<string,{failures:number;at:number}>();
  constructor(private readonly pool:Pool,private readonly store:Pick<ClimbingStore,'syncProviderMedia'>,private readonly provider:HttpMediaSnapshots,
    private readonly now:()=>number=Date.now){}
  async poll(stopped:()=>boolean=()=>false){
    let more=false,failure:unknown,succeeded=false,attempted=false;
    for(const provider of this.provider.providers()){
      if(stopped())break;
      const waiting=this.retry.get(provider);if(waiting&&waiting.at>this.now())continue;
      attempted=true;
      const client=await this.pool.connect();let locked=false;
      try{
        locked=Boolean((await client.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) locked",['climbing:media:'+provider])).rows[0].locked);
        if(!locked)continue;
        await client.query('INSERT INTO climbing.media_provider_cursors(provider) VALUES($1) ON CONFLICT DO NOTHING',[provider]);
        let after=(await client.query('SELECT through::text FROM climbing.media_provider_cursors WHERE provider=$1',[provider])).rows[0].through as string;
        const page=await this.provider.changes(provider,after);
        for(const entry of page.entries){
          if(stopped())break;
          const snapshot=await this.provider.snapshot(provider,entry.placeId);
          if(BigInt(snapshot.content.revision)<BigInt(entry.sequence))throw new SourceProofFailure();
          await this.store.syncProviderMedia(snapshot.content,()=>this.provider.snapshot(provider,entry.placeId));
          const updated=await client.query(`UPDATE climbing.media_provider_cursors SET through=$3,refreshed_at=clock_timestamp()
            WHERE provider=$1 AND through=$2`,[provider,after,entry.sequence]);
          if(updated.rowCount!==1)throw Error('Media provider cursor changed');after=entry.sequence;
        }
        more||=page.hasMore;succeeded=true;this.retry.delete(provider);
      }catch(error){failure??=error;const failures=(this.retry.get(provider)?.failures??0)+1;
        this.retry.set(provider,{failures,at:this.now()+Math.min(300_000,5000*2**(failures-1))});}finally{
        try{if(locked)await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))",['climbing:media:'+provider]);}
        finally{client.release();}
      }
    }
    // Only when no provider could be read does the whole pass back off; a failing provider is still reported.
    if(failure&&(!succeeded||!attempted))throw failure;
    if(failure)console.error(JSON.stringify({event:'climbing-media-provider-retained-for-retry',
      reason:failure instanceof Error?failure.constructor.name+': '+failure.message.slice(0,200):'unknown'}));
    return more;
  }
}
export function startMediaSynchronization(service:MediaSynchronization,onError:(error:unknown)=>void){
  return durablePass('media',async signal=>await service.poll(()=>signal.aborted)?100:5000,onError);
}
