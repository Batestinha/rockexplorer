import {describe,it,expect,vi} from 'vitest';
import {MediaSynchronization,MediaProviderFlood,PARK_FLOOD,PARK_RECHECK_MIN_MS,PARKED_ALERT_MS} from '../src/media-sync.js';
import {SourceProofFailure} from '../src/source-proof.js';

type Parked={provider:string;place_id:string;sequence:bigint;reason:string;parked_at:number;attempts:number;next_check_at:number};
/** The provider cursor and parked set as PostgreSQL holds them, for exactly the statements MediaSynchronization runs. */
function database(){
  const db={now:1_000_000,cursors:new Map<string,{through:string;refreshed_at:number|null}>(),parked:[] as Parked[]};
  const query=async(sql:string,values:unknown[]=[])=>{
    const q=sql.replace(/\s+/gu,' ').trim();
    if(/^(BEGIN|COMMIT|ROLLBACK)$/u.test(q))return {rows:[],rowCount:0};
    if(q.startsWith('SELECT pg_try_advisory_lock'))return {rows:[{locked:true}],rowCount:1};
    if(q.startsWith('SELECT pg_advisory_unlock'))return {rows:[{}],rowCount:1};
    if(q.startsWith('INSERT INTO climbing.media_provider_cursors')){if(!db.cursors.has(values[0] as string))db.cursors.set(values[0] as string,{through:'0',refreshed_at:null});return {rows:[],rowCount:1};}
    if(q.startsWith('SELECT through::text FROM climbing.media_provider_cursors'))return {rows:[{through:db.cursors.get(values[0] as string)!.through}],rowCount:1};
    if(q.startsWith('UPDATE climbing.media_provider_cursors')){
      const cursor=db.cursors.get(values[0] as string)!;if(cursor.through!==values[1])return {rows:[],rowCount:0};
      cursor.through=values[2] as string;cursor.refreshed_at=db.now;return {rows:[],rowCount:1};
    }
    if(q.startsWith('SELECT DISTINCT place_id FROM climbing.media_provider_parked'))
      return {rows:[...new Set(db.parked.filter(p=>p.provider===values[0]).map(p=>p.place_id))].map(place_id=>({place_id})),rowCount:1};
    if(q.startsWith('INSERT INTO climbing.media_provider_parked')){
      const [provider,place_id,sequence,reason,delay]=values as [string,string,string,string,number];
      if(!db.parked.some(p=>p.provider===provider&&p.place_id===place_id&&p.sequence===BigInt(sequence)))
        db.parked.push({provider,place_id,sequence:BigInt(sequence),reason,parked_at:db.now,attempts:0,next_check_at:db.now+delay});
      return {rows:[],rowCount:1};
    }
    if(q.startsWith('SELECT place_id,min(sequence)::text oldest')){
      const places=new Map<string,Parked[]>();
      for(const p of db.parked.filter(p=>p.provider===values[0]))places.set(p.place_id,[...places.get(p.place_id)??[],p]);
      const rows=[...places.entries()].filter(([,rows])=>Math.min(...rows.map(r=>r.next_check_at))<=db.now)
        .sort(([,a],[,b])=>Number(a.reduce((m,r)=>r.sequence<m?r.sequence:m,a[0]!.sequence)-b.reduce((m,r)=>r.sequence<m?r.sequence:m,b[0]!.sequence)))
        .map(([place_id,rows])=>({place_id,oldest:String(rows.reduce((m,r)=>r.sequence<m?r.sequence:m,rows[0]!.sequence)),
          newest:String(rows.reduce((m,r)=>r.sequence>m?r.sequence:m,rows[0]!.sequence)),attempts:Math.max(...rows.map(r=>r.attempts))}));
      return {rows,rowCount:rows.length};
    }
    if(q.startsWith('DELETE FROM climbing.media_provider_parked')){
      const before=db.parked.length;db.parked=db.parked.filter(p=>!(p.provider===values[0]&&p.place_id===values[1]&&p.sequence<=BigInt(values[2] as string)));
      return {rows:[],rowCount:before-db.parked.length};
    }
    if(q.startsWith('UPDATE climbing.media_provider_parked')){
      for(const p of db.parked)if(p.provider===values[0]&&p.place_id===values[1]){p.attempts++;p.reason=values[2] as string;p.next_check_at=db.now+(values[3] as number);}
      return {rows:[],rowCount:1};
    }
    if(q.startsWith('SELECT count(DISTINCT place_id)::int places')){
      const old=db.parked.filter(p=>p.provider===values[0]&&p.parked_at<db.now-(values[1] as number));
      return {rows:[{places:new Set(old.map(p=>p.place_id)).size,oldest:old.length?new Date(Math.min(...old.map(p=>p.parked_at))):null}],rowCount:1};
    }
    if(q.startsWith('SELECT provider,through::text,refreshed_at'))
      return {rows:[...db.cursors.entries()].map(([provider,c])=>({provider,through:c.through,refreshed_at:c.refreshed_at?new Date(c.refreshed_at):null})),rowCount:1};
    if(q.startsWith('SELECT provider,place_id,min(sequence)::text oldest')){
      const groups=new Map<string,Parked[]>();for(const p of db.parked)groups.set(p.provider+'|'+p.place_id,[...groups.get(p.provider+'|'+p.place_id)??[],p]);
      return {rows:[...groups.values()].map(rows=>{const sorted=[...rows].sort((a,b)=>Number(a.sequence-b.sequence));return {provider:rows[0]!.provider,place_id:rows[0]!.place_id,
        oldest:String(sorted[0]!.sequence),changes:rows.length,parked_at:new Date(Math.min(...rows.map(r=>r.parked_at))),attempts:Math.max(...rows.map(r=>r.attempts)),
        reason:sorted[0]!.reason,next_check_at:new Date(Math.min(...rows.map(r=>r.next_check_at)))};}),rowCount:1};
    }
    throw Error('Unexpected statement: '+q.slice(0,80));
  };
  const client={query,release:()=>undefined};
  return {db,pool:{connect:async()=>client,query} as never};
}
/** A provider feed and per-place snapshot revisions the test moves forward. */
function provider(){
  const feed:{sequence:string;placeId:string}[]=[],revisions=new Map<string,string>(),fail=new Map<string,unknown>();
  const value={providers:()=>['ROCKDEV'],
    changes:vi.fn(async(_provider:string,after:string)=>{const entries=feed.filter(e=>BigInt(e.sequence)>BigInt(after)).slice(0,20);
      return {entries,through:entries.at(-1)?.sequence??after,hasMore:false};}),
    snapshot:vi.fn(async(_provider:string,placeId:string)=>{const error=fail.get(placeId);if(error)throw error;
      return {content:{provider:'ROCKDEV',placeId,revision:revisions.get(placeId)??'0',assetIds:[],media:[]}};})};
  return {feed,revisions,fail,value:value as never,calls:value};
}
function sync(){
  const {db,pool}=database(),p=provider(),applied:{placeId:string;revision:string}[]=[];
  const store={syncProviderMedia:vi.fn(async(content:{placeId:string;revision:string})=>{applied.push({placeId:content.placeId,revision:content.revision});})};
  const make=()=>new MediaSynchronization(pool,store as never,p.value,()=>db.now);
  return {db,p,applied,make,service:make()};
}

describe('a place whose media cannot be synchronized yet waits on its own',()=>{
  it('parks a lagging place mid-feed while the places after it keep publishing',async()=>{
    const t=sync();
    t.p.feed.push({sequence:'1',placeId:'A'},{sequence:'2',placeId:'B'},{sequence:'3',placeId:'C'});
    t.p.revisions.set('A','1');t.p.revisions.set('B','1');t.p.revisions.set('C','3');
    await t.service.poll();
    expect(t.applied).toEqual([{placeId:'A',revision:'1'},{placeId:'C',revision:'3'}]);
    expect(t.db.cursors.get('ROCKDEV')!.through).toBe('3');
    expect(t.db.parked.map(p=>[p.place_id,String(p.sequence),p.reason])).toEqual([['B','2','Snapshot revision 1 is behind change 2']]);
    // A later change of the parked place parks behind it without a snapshot; the next place applies.
    t.p.feed.push({sequence:'4',placeId:'B'},{sequence:'5',placeId:'D'});t.p.revisions.set('D','5');
    const reads=t.p.calls.snapshot.mock.calls.length;
    await t.service.poll();
    expect(t.p.calls.snapshot.mock.calls.slice(reads).map(call=>call[1])).toEqual(['D']);
    expect(t.applied.at(-1)).toEqual({placeId:'D',revision:'5'});
    expect(t.db.parked.map(p=>String(p.sequence))).toEqual(['2','4']);
    expect(t.db.parked[1]!.reason).toBe('Waits behind an earlier parked change of this place');
    expect(t.db.cursors.get('ROCKDEV')!.through).toBe('5');
  });
  it('applies a caught-up place in order, never a newer change before an older one',async()=>{
    const t=sync();
    t.p.feed.push({sequence:'2',placeId:'B'},{sequence:'4',placeId:'B'});t.p.revisions.set('B','1');
    await t.service.poll();expect(t.db.parked.map(p=>String(p.sequence))).toEqual(['2','4']);
    // Not due yet: nothing is re-read.
    t.p.revisions.set('B','3');t.db.now+=PARK_RECHECK_MIN_MS-1;await t.service.poll();expect(t.applied).toEqual([]);
    // Due: revision 3 covers change 2 only; change 4 keeps waiting with its own reason.
    t.db.now+=1;await t.service.poll();
    expect(t.applied).toEqual([{placeId:'B',revision:'3'}]);
    expect(t.db.parked.map(p=>[String(p.sequence),p.reason])).toEqual([['4','Snapshot revision 3 is behind change 4']]);
    t.p.revisions.set('B','4');t.db.now+=60*60_000;await t.service.poll();
    expect(t.applied).toEqual([{placeId:'B',revision:'3'},{placeId:'B',revision:'4'}]);
    expect(t.db.parked).toEqual([]);
    // Released, the place publishes normally again.
    t.p.feed.push({sequence:'6',placeId:'B'});t.p.revisions.set('B','6');await t.service.poll();
    expect(t.applied.at(-1)).toEqual({placeId:'B',revision:'6'});
  });
  it('keeps parked changes across a restart and releases them afterwards',async()=>{
    const t=sync();
    t.p.feed.push({sequence:'7',placeId:'B'});t.p.fail.set('B',new SourceProofFailure());
    await t.service.poll();
    expect(t.db.parked).toHaveLength(1);expect(t.db.parked[0]!.reason).toMatch(/^SourceProofFailure/u);
    expect(t.db.cursors.get('ROCKDEV')!.through).toBe('7');
    const restarted=t.make();t.p.fail.delete('B');t.p.revisions.set('B','7');t.db.now+=PARK_RECHECK_MIN_MS;
    await restarted.poll();
    expect(t.applied).toEqual([{placeId:'B',revision:'7'}]);expect(t.db.parked).toEqual([]);
  });
  it('treats a provider that refuses every snapshot as the provider failing, not every place',async()=>{
    const t=sync();
    for(let i=1;i<=PARK_FLOOD+3;i++){t.p.feed.push({sequence:String(i),placeId:'P'+i});t.p.fail.set('P'+i,new SourceProofFailure());}
    const error=vi.spyOn(console,'error').mockImplementation(()=>undefined);
    await expect(t.service.poll()).rejects.toBeInstanceOf(MediaProviderFlood);
    error.mockRestore();
    expect(t.db.parked).toHaveLength(PARK_FLOOD);expect(t.db.cursors.get('ROCKDEV')!.through).toBe(String(PARK_FLOOD));
  });
  it('does not park on a transport failure: the cursor stays and the provider backs off',async()=>{
    const t=sync();
    t.p.feed.push({sequence:'1',placeId:'A'});t.p.fail.set('A',new TypeError('fetch failed'));
    await expect(t.service.poll()).rejects.toBeInstanceOf(TypeError);
    expect(t.db.parked).toEqual([]);expect(t.db.cursors.get('ROCKDEV')!.through).toBe('0');
  });
  it('alerts once an hour about changes parked too long, and reports reasons and ages',async()=>{
    const t=sync();
    t.p.feed.push({sequence:'2',placeId:'B'});t.p.revisions.set('B','1');await t.service.poll();
    const error=vi.spyOn(console,'error').mockImplementation(()=>undefined);
    t.db.now+=PARKED_ALERT_MS+1;await t.service.poll();await t.service.poll();
    const alerts=error.mock.calls.map(call=>JSON.parse(String(call[0]))).filter(line=>line.event==='climbing-media-parked-overdue');
    expect(alerts).toEqual([expect.objectContaining({level:50,provider:'ROCKDEV',places:1})]);
    t.db.now+=3600_000;await t.service.poll();
    expect(error.mock.calls.filter(call=>String(call[0]).includes('climbing-media-parked-overdue'))).toHaveLength(2);
    error.mockRestore();
    const status=await t.service.status();
    expect(status.providers).toEqual([expect.objectContaining({provider:'ROCKDEV',through:'2',parkedPlaces:1})]);
    expect(status.parked).toEqual([expect.objectContaining({placeId:'B',oldestSequence:'2',changes:1,overdue:true,
      reason:'Snapshot revision 1 is behind change 2'})]);
    expect(status.parked[0]!.ageSeconds).toBeGreaterThan(PARKED_ALERT_MS/1000);
  });
});
