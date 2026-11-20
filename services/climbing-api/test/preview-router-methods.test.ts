import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {ClimbingStore} from '../src/store.js';
import {newSourceRecord} from '../../../src/climbing/record-state.js';
import {emptySourceFields} from '../src/source-record.js';

// 11-20: a terminal preview wrapped the router in an object spread, which drops class methods; without forPoints the
// preview measured parkings the old way (the routing selection) while apply would not. A preview must run apply's code.
class PointRouter{
  calls:string[]=[];
  async forLines(){this.calls.push('forLines');return undefined;}
  async forPoints(points:unknown[]){this.calls.push(`forPoints:${points.length}`);
    return {binding:{releaseId:'release-1',manifestSha256:'a'.repeat(64)},holds:()=>true,
      nearest:(p:[number,number])=>({coordinate:p,distanceMetres:4,highway:'secondary'})};}
  async evidence(){throw Error('no Valhalla in this test');}
}
describe('a terminal preview runs the same router methods as apply',()=>{
  it('measures parkings through forPoints, never the routing selection',async()=>{
    const id=randomUUID(),fields=emptySourceFields('PARKING','Place P1') as Record<string,unknown>;
    Object.assign(fields,{stage:'DEVELOPMENT_ADVANCED',spatial:{point:{type:'Point',coordinates:[-9.4195,38.7784]},footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]}});
    const state=newSourceRecord(id,{key:`rocksuite:${randomUUID()}:${id}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[]});
    const client={release:()=>{},query:async(sql:string)=>{
      if(/^SELECT state FROM climbing\.records/u.test(sql))return {rows:[{state}]};
      if(sql.includes('pg_column_size'))return {rows:[{count:1,bytes:'1'}]};
      if(sql.includes('max(sequence)'))return {rows:[{through:'1'}]};
      return {rows:[]};}};
    const store=new ClimbingStore({connect:async()=>client,query:client.query} as never),router=new PointRouter();
    const pass=await store.approachTerminals(router as never,{apply:false});
    expect(router.calls).toEqual(['forPoints:0','forPoints:1']);
    expect(pass.plan.parkings).toEqual([{parkingId:id,distanceMetres:4,covered:true}]);
  });
});
