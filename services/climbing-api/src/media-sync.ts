import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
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
  private async request(provider:Provider,path:string,body?:unknown){
    const endpoint=this.endpoints[provider];if(!endpoint)throw new SourceProofFailure();
    const signal=AbortSignal.timeout(10000);
    return boundedJson(await this.transport(endpoint.origin+'/v1/providers/rockdb-explorer/'+path,{
      method:body?'POST':'GET',redirect:'error',signal,headers:{authorization:'Bearer '+endpoint.token,'content-type':'application/json','cache-control':'no-store'},
      ...(body?{body:JSON.stringify(body)}:{})}),4*1024*1024,signal);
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

/** Parked changes are re-read 30 s after parking, doubling to 30 min; an entry parked over PARKED_ALERT_MS raises an
 * error-level alert once an hour per provider. More than PARK_FLOOD consecutive new parks in one page is a provider
 * fault (for example every snapshot refused), not a place's: the pass stops there and the provider backs off. */
export const PARK_RECHECK_MIN_MS=30_000,PARK_RECHECK_MAX_MS=30*60_000,PARKED_ALERT_MS=6*3600_000,PARK_FLOOD=5;
const transportFailure=(error:unknown)=>error instanceof TypeError||['AbortError','TimeoutError'].includes((error as {name?:string})?.name??'');
const reasonOf=(error:unknown)=>(error instanceof Error?error.constructor.name+': '+error.message:'Unknown failure').slice(0,500);
const behind=(revision:string,sequence:string)=>`Snapshot revision ${revision} is behind change ${sequence}`;
export class MediaProviderFlood extends Error{constructor(readonly provider:string){super(`More than ${PARK_FLOOD} consecutive changes could not be synchronized`);}}
type Client=Pick<PoolClient,'query'>;

export class MediaSynchronization{
  /** A provider that fails waits on its own (5 s doubling to 5 min): one unreachable provider, such as one configured
   * before its endpoints are live, never slows the others. */
  private readonly retry=new Map<string,{failures:number;at:number}>();
  private readonly alerted=new Map<string,number>();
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
        await this.recheck(client,provider,stopped);
        let after=(await client.query('SELECT through::text FROM climbing.media_provider_cursors WHERE provider=$1',[provider])).rows[0].through as string;
        const page=await this.provider.changes(provider,after);
        const parked=new Set((await client.query<{place_id:string}>('SELECT DISTINCT place_id FROM climbing.media_provider_parked WHERE provider=$1',[provider])).rows.map(row=>row.place_id));
        let flood=0;
        for(const entry of page.entries){
          if(stopped())break;
          // A later change of a parked place waits behind it, so that place's changes apply in order.
          let reason=parked.has(entry.placeId)?'Waits behind an earlier parked change of this place':undefined;
          if(!reason)try{
            const snapshot=await this.provider.snapshot(provider,entry.placeId);
            if(BigInt(snapshot.content.revision)<BigInt(entry.sequence))reason=behind(snapshot.content.revision,entry.sequence);
            else await this.store.syncProviderMedia(snapshot.content,()=>this.provider.snapshot(provider,entry.placeId));
          }catch(error){if(transportFailure(error))throw error;reason=reasonOf(error);}
          if(reason&&!parked.has(entry.placeId)&&++flood>PARK_FLOOD)throw new MediaProviderFlood(provider);
          if(!reason)flood=0;
          await this.advance(client,provider,after,entry,reason);
          if(reason)parked.add(entry.placeId);
          after=entry.sequence;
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
  /** Moves the cursor past one change; a parked change is stored in the same transaction, so none is ever lost. */
  private async advance(client:Client,provider:string,after:string,entry:{sequence:string;placeId:string},reason?:string){
    await client.query('BEGIN');
    try{
      if(reason)await client.query(`INSERT INTO climbing.media_provider_parked(provider,place_id,sequence,reason,next_check_at)
        VALUES($1,$2,$3,$4,clock_timestamp()+$5::bigint*interval '1 millisecond') ON CONFLICT DO NOTHING`,[provider,entry.placeId,entry.sequence,reason,PARK_RECHECK_MIN_MS]);
      const updated=await client.query(`UPDATE climbing.media_provider_cursors SET through=$3,refreshed_at=clock_timestamp()
        WHERE provider=$1 AND through=$2`,[provider,after,entry.sequence]);
      if(updated.rowCount!==1)throw Error('Media provider cursor changed');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>undefined);throw error;}
  }
  /** Parked places whose re-check is due read their current snapshot. One at or past a parked change applies (a
   * snapshot is the place's whole media state, so it covers every earlier change) and releases those changes; a
   * lagging or refused one waits longer. Overdue parks raise an alert, not just a back-off log. */
  private async recheck(client:Client,provider:string,stopped:()=>boolean){
    const due=(await client.query<{place_id:string;oldest:string;newest:string;attempts:number}>(`SELECT place_id,min(sequence)::text oldest,
        max(sequence)::text newest,max(attempts)::int attempts FROM climbing.media_provider_parked WHERE provider=$1
      GROUP BY place_id HAVING min(next_check_at)<=clock_timestamp() ORDER BY min(sequence) LIMIT 20`,[provider])).rows;
    for(const place of due){
      if(stopped())break;
      let reason:string|undefined;
      try{
        const snapshot=await this.provider.snapshot(provider,place.place_id),revision=snapshot.content.revision;
        if(BigInt(revision)<BigInt(place.oldest))reason=behind(revision,place.oldest);
        else{
          await this.store.syncProviderMedia(snapshot.content,()=>this.provider.snapshot(provider,place.place_id));
          await client.query('DELETE FROM climbing.media_provider_parked WHERE provider=$1 AND place_id=$2 AND sequence<=$3',[provider,place.place_id,revision]);
          if(BigInt(revision)<BigInt(place.newest))reason=behind(revision,place.newest);
        }
      }catch(error){if(transportFailure(error))throw error;reason=reasonOf(error);}
      if(reason)await client.query(`UPDATE climbing.media_provider_parked SET attempts=attempts+1,reason=$3,
          next_check_at=clock_timestamp()+$4::bigint*interval '1 millisecond' WHERE provider=$1 AND place_id=$2`,
        [provider,place.place_id,reason,Math.min(PARK_RECHECK_MAX_MS,PARK_RECHECK_MIN_MS*2**Math.min(place.attempts+1,10))]);
    }
    const overdue=(await client.query<{places:number;oldest:Date|null}>(`SELECT count(DISTINCT place_id)::int places,min(parked_at) oldest
      FROM climbing.media_provider_parked WHERE provider=$1 AND parked_at<clock_timestamp()-$2::bigint*interval '1 millisecond'`,[provider,PARKED_ALERT_MS])).rows[0];
    if(overdue?.places&&this.now()-(this.alerted.get(provider)??-Infinity)>=3600_000){
      this.alerted.set(provider,this.now());
      console.error(JSON.stringify({level:50,event:'climbing-media-parked-overdue',provider,places:overdue.places,
        oldestParkedAt:overdue.oldest?new Date(overdue.oldest).toISOString():null}));
    }
  }
  /** Cursors and every parked change with its reason and age, for the owner's operators and the monitor. */
  async status(){
    const cursors=(await this.pool.query<{provider:string;through:string;refreshed_at:Date|null}>(
      'SELECT provider,through::text,refreshed_at FROM climbing.media_provider_cursors ORDER BY provider')).rows;
    const parked=(await this.pool.query<{provider:string;place_id:string;oldest:string;changes:number;parked_at:Date;attempts:number;reason:string;next_check_at:Date}>(
      `SELECT provider,place_id,min(sequence)::text oldest,count(*)::int changes,min(parked_at) parked_at,max(attempts)::int attempts,
        (array_agg(reason ORDER BY sequence))[1] reason,min(next_check_at) next_check_at FROM climbing.media_provider_parked
      GROUP BY 1,2 ORDER BY min(parked_at) LIMIT 200`)).rows;
    const at=this.now();
    return {schemaVersion:1 as const,providers:cursors.map(c=>({provider:c.provider,through:c.through,refreshedAt:c.refreshed_at?new Date(c.refreshed_at).toISOString():null,
        parkedPlaces:parked.filter(p=>p.provider===c.provider).length})),
      parked:parked.map(p=>({provider:p.provider,placeId:p.place_id,oldestSequence:p.oldest,changes:p.changes,reason:p.reason,attempts:p.attempts,
        parkedAt:new Date(p.parked_at).toISOString(),ageSeconds:Math.max(0,Math.round((at-new Date(p.parked_at).getTime())/1000)),
        nextCheckAt:new Date(p.next_check_at).toISOString(),overdue:at-new Date(p.parked_at).getTime()>=PARKED_ALERT_MS}))};
  }
}
export function startMediaSynchronization(service:MediaSynchronization,onError:(error:unknown)=>void){
  let stopped=false,timer:ReturnType<typeof setTimeout>|undefined,pending:Promise<void>|undefined;
  // A provider that keeps failing is retried less and less often (5 s doubling to 5 min), not every 5 s for ever.
  let failures=0;
  const run=async()=>{let more=false;
    try{more=await service.poll(()=>stopped);failures=0;}catch(error){failures++;onError(error);}
    const wait=failures?Math.min(300_000,5000*2**(failures-1)):more?100:5000;
    if(!stopped){timer=setTimeout(()=>{pending=run();},wait);timer.unref();}};
  pending=run();return async()=>{stopped=true;if(timer)clearTimeout(timer);await pending;};
}
