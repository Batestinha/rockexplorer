import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {GeographicSearchSession,type GeographicSearchSource} from '../src/geographic-search.js';
import type {GeographicGroup} from '../src/GeographicResults.js';
import type {GeographicRegion} from '../src/map/offline-geography.js';
const entry=(id:string,name:string,lng=-9.1,lat=38.4)=>({featureId:id,name,aliases:[],importance:1,category:'BEACH',locality:null,localityRelation:'UNKNOWN' as const,
  location:{type:'Point' as const,coordinates:[lng,lat] as [number,number]},bounds:{west:lng,south:lat,east:lng,north:lat}});
const region:GeographicRegion={snapshot:{snapshotId:'snap',snapshotAt:'2026-01-01T00:00:00Z'},bounds:{west:-10,south:38,east:-9,north:39},entries:[entry('a','Praia da Califórnia'),entry('b','California Beach')]};
const ready=(entries:GeographicGroup['entries'],nextCursor:string|null=null):GeographicGroup=>({state:'READY',entries,message:null,nextCursor,snapshot:null});
function session(search:GeographicSearchSource['search'],regions?:GeographicSearchSource['regions']){
  const source={search:vi.fn(search),...(regions?{regions}:{})},value=new GeographicSearchSession(source,180),states:string[]=[];
  value.subscribe(()=>states.push(JSON.stringify(value.getSnapshot())));return {value,source,states};
}
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers());
describe('shared geographic search',()=>{
  it('debounces typing and cancels the superseded request',async()=>{
    const {value,source}=session(async(query,signal)=>{await new Promise(r=>setTimeout(r,50));signal.throwIfAborted();return ready([entry(query.q,query.q)]);});
    value.update({q:'c',offline:false});value.update({q:'ca',offline:false});
    expect(value.getSnapshot().loading).toBe(true);expect(source.search).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(180);expect(source.search).toHaveBeenCalledTimes(1);
    expect(source.search.mock.calls[0]![0]).toEqual({q:'ca',limit:25});
    value.update({q:'cal',offline:false});await vi.advanceTimersByTimeAsync(300);
    expect(source.search).toHaveBeenCalledTimes(2);expect(source.search.mock.calls[0]![1].aborted).toBe(true);
    expect(value.getSnapshot().group?.entries.map(e=>e.name)).toEqual(['cal']);expect(value.getSnapshot().loading).toBe(false);
  });
  it('answers coordinates and empty text locally and reports an unavailable provider',async()=>{
    const {value,source}=session(async()=>{throw new TypeError('down');});
    value.update({q:'38.4, -9.1',offline:false});expect(source.search).not.toHaveBeenCalled();
    expect(value.getSnapshot()).toEqual({group:{state:'READY',entries:[],message:null,nextCursor:null,snapshot:null},loading:false,canPrevious:false,canNext:false});
    value.update({q:'  ',offline:false});expect(value.getSnapshot().group).toBeUndefined();
    value.update({q:'arrábida',offline:false});await vi.advanceTimersByTimeAsync(200);
    expect(value.getSnapshot().group).toMatchObject({state:'UNAVAILABLE',message:'Geographic search is temporarily unavailable.'});
    source.search.mockResolvedValue(ready([entry('x','Arrábida')]));value.retry();await vi.advanceTimersByTimeAsync(200);
    expect(value.getSnapshot().group?.entries).toHaveLength(1);
  });
  it('pages forward and back with the ranking origin that was current when the query changed',async()=>{
    const {value,source}=session(async query=>ready([entry(query.geographicCursor??'first','x')],query.geographicCursor?null:'page2'));
    value.update({q:'x',offline:false,proximity:{longitude:-9,latitude:38}});await vi.advanceTimersByTimeAsync(200);
    expect(value.getSnapshot()).toMatchObject({canPrevious:false,canNext:true});
    value.update({q:'x',offline:false,proximity:{longitude:-8,latitude:39}});
    expect(source.search).toHaveBeenCalledTimes(1);
    value.next();await vi.advanceTimersByTimeAsync(200);
    expect(source.search.mock.calls[1]![0]).toEqual({q:'x',limit:25,geographicCursor:'page2',longitude:-9,latitude:38});
    expect(value.getSnapshot()).toMatchObject({canPrevious:true,canNext:false});
    value.previous();await vi.advanceTimersByTimeAsync(200);
    expect(source.search).toHaveBeenCalledTimes(3);expect(value.getSnapshot().group?.entries[0]!.featureId).toBe('first');
    value.update({q:'x',offline:false,refresh:1,proximity:{longitude:-8,latitude:39}});await vi.advanceTimersByTimeAsync(200);
    expect(source.search.mock.calls[3]![0]).toEqual({q:'x',limit:25,longitude:-8,latitude:39});
  });
  it('searches downloaded regions while offline, without the live provider or a delay',async()=>{
    const {value,source}=session(async()=>ready([]),()=>[region]);
    value.update({q:'californa',offline:true});await vi.advanceTimersByTimeAsync(0);
    expect(source.search).not.toHaveBeenCalled();
    expect(value.getSnapshot().group).toMatchObject({state:'READY',message:'Searching 1 downloaded map region.'});
    expect(value.getSnapshot().group?.entries.map(e=>e.featureId).sort()).toEqual(['a','b']);
    const none=session(async()=>ready([]));none.value.update({q:'california',offline:true});await vi.advanceTimersByTimeAsync(0);
    expect(none.value.getSnapshot().group).toMatchObject({state:'UNAVAILABLE',message:'Download a map region to search its places and POIs offline.'});
    const failing=session(async()=>ready([]),()=>Promise.reject(Error('Saved geographic search data is incomplete')));
    failing.value.update({q:'california',offline:true});await vi.advanceTimersByTimeAsync(0);
    expect(failing.value.getSnapshot().group).toMatchObject({state:'UNAVAILABLE',message:'Saved geographic search data is incomplete'});
  });
});
