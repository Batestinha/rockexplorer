import {describe,it,expect} from 'vitest';
import type {PoolClient} from 'pg';
import {creationEntry,exportDiscoveryCreations,verifyDiscoveryOrigins} from '../src/discovery-creations.js';
const record={id:'11111111-1111-4111-8111-111111111111',revision:1,kind:'BOULDER',name:'History',description:'',parentId:null,
  stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',generated:false,spatial:{point:{type:'Point',coordinates:[-9,38]},footprint:null,
  horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],grade:null,
  sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null};
const row=(value:unknown)=>({id:record.id,sequence:'1',created_at:'2026-11-06T00:00:00Z',record:value});
describe('owner discovery creation export',()=>{
  it('uses the shared historical decoder without rewriting original kind, stage or position',()=>{
    const original={...record,kind:'LOW_CLIFF',stage:'POTENTIAL_UNVISITED',visibility:'MEMBERS'};
    const value=creationEntry(row(original))!;
    expect(value.record).toMatchObject({kind:'BOULDER',stage:'DEVELOPMENT_STARTED',visibility:'PUBLIC',spatial:record.spatial});
    expect(original.kind).toBe('LOW_CLIFF');expect(value.originalSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(creationEntry(row({...original,name:'Other'}))!.originalSha256).not.toBe(value.originalSha256);
  });
  it('does not use later corrections to turn an unlocated, busted or nonphysical creation into a find',()=>{
    expect(creationEntry(row({...record,spatial:{...record.spatial,point:null}}))).toBeNull();
    expect(creationEntry(row({...record,stage:'BUSTED'}))).toBeNull();
    expect(creationEntry(row({...record,kind:'SECTOR'}))).toBeNull();
    expect(()=>creationEntry({...row(record),id:'other'})).toThrow('identity');
  });
  it('exports a bounded historical snapshot using first revisions, not current record geometry',async()=>{
    const statements:string[]=[];let pages=0;
    const c={query:async(sql:string)=>{statements.push(sql);return {rows:sql.includes('max(sequence)')?[{through:'15'}]:pages++===0?[row(record)]:[]};}} as unknown as PoolClient;
    const exported=await exportDiscoveryCreations(c,'2026-11-14T20:06:44Z');
    expect(exported.entries).toHaveLength(1);expect(exported.through).toBe('15');
    expect(statements.join('\n')).toContain('ORDER BY revision LIMIT 1');
    expect(statements.join('\n')).not.toMatch(/UPDATE|INSERT|DELETE/);
  });
  it('verifies exact provenance on canonical owner records, detecting missing, different and duplicate origins',async()=>{
    const origin={leadId:'lead',leadKind:'OPPORTUNITY',scope:'AREA',target:'BOULDER',outcome:'SUCCEEDED',
      sourceOwner:'ROCKDEV',consumedAt:'2026-11-15T00:00:00Z',sourceCandidateId:record.id,sourceSha256:'a'.repeat(64)};
    const input={contract:'rockdev.opportunity-backfill-provenance.v1',entries:[{placeId:record.id,origins:[origin]}]};
    const check=(origins:unknown[])=>verifyDiscoveryOrigins({query:async()=>({rows:[{id:record.id,origins}]})} as unknown as PoolClient,input);
    expect(await check([origin])).toMatchObject({matched:1,verified:true});
    for(const origins of [[],[origin,origin],[{...origin,sourceSha256:'b'.repeat(64)}]])expect((await check(origins)).verified).toBe(false);
  });
});
