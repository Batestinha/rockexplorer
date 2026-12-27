import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {explorerPage} from '../src/climbing/explorer-districts.js';

function record(id:string,kind:ClimbingRecord['kind'],point:[number,number]|null,parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,spatial:point?{point:{type:'Point',coordinates:point},footprint:null,precision:'PRECISE',horizontalUncertaintyMetres:5,evidenceIds:[]}:
      {point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
const index=(records:ClimbingRecord[],aliases=new Map<string,string>())=>
  new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z'})),aliases,'7');
const places=()=>[record('arrabida','REGION',[-8.98,38.48]),record('capuchos','REGION',[-9.43,38.78]),record('cabo-da-roca','REGION',[-9.5005,38.7804]),
  record('siurana','REGION',[0.93,41.26]),record('unplaced','REGION',null),
  record('boulder','BOULDER',[-9.39,38.79],'capuchos'),record('problem','PROBLEM',null,'boulder')];
const ids=async(value:ClimbingExplorerIndex,query:unknown)=>(await explorerPage(value,query)).items.map(item=>item.id);

describe('explorer pages within a district',()=>{
  it('returns only the district, counts it and pages through it',async()=>{
    const value=index(places()),query={kind:'REGION',within:'region:nuts:PT1A'};
    expect(await explorerPage(value,query)).toMatchObject({total:2,offset:0,limit:100,unlocated:0,revision:'7'});
    // A cliff on the coastline belongs to the district, as on the map.
    expect(await ids(value,query)).toEqual(['cabo-da-roca','capuchos']);
    expect(await explorerPage(value,{...query,limit:1,offset:1})).toMatchObject({total:2,offset:1,limit:1,items:[{id:'capuchos'}]});
  });
  it('takes a country, and keeps the other filters',async()=>{
    const value=index(places());
    expect(await ids(value,{kind:'REGION',within:'country:PT'})).toEqual(['arrabida','cabo-da-roca','capuchos']);
    expect(await ids(value,{kind:'REGION',within:'country:PT',q:'CAPU'})).toEqual(['capuchos']);
  });
  it('places a climb by its boulder',async()=>{
    const value=index(places());
    expect(await ids(value,{kind:'PROBLEM',within:'region:nuts:PT1A'})).toEqual(['problem']);
    expect(await ids(value,{kind:'PROBLEM',within:'region:nuts:PT11'})).toEqual([]);
  });
  it('filters a district before folding a matching branch',async()=>{
    const value=index(places()),q={within:'region:nuts:PT1A',mode:'TREE',outline:'true',discipline:'BOULDERING'};
    expect(await explorerPage(value,q)).toMatchObject({total:1,matches:1,items:[{id:'capuchos'}]});
    expect(await ids(value,{...q,parent:'capuchos'})).toEqual(['boulder']);
    expect(await ids(value,{...q,parent:'missing'})).toEqual([]);
  });
  it('holds nothing for an unknown district and still refuses an invalid query',async()=>{
    const value=index(places());
    expect(await explorerPage(value,{within:'region:nuts:NOWHERE'})).toMatchObject({items:[],total:0});
    await expect(explorerPage(value,{within:'region:nuts:PT1A',limit:0})).rejects.toThrow();
  });
  it('leaves record and alias parents as they were',async()=>{
    const value=index(places(),new Map([['region:old','capuchos']]));
    for(const within of ['capuchos','region:old'])expect(await explorerPage(value,{within})).toEqual(value.page({within}));
    expect(await ids(value,{within:'region:old'})).toEqual(['boulder','capuchos','problem']);
  });
});
