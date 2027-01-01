import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {explorerPage,explorerSnapshot,explorerExportPage} from '../src/climbing/explorer-districts.js';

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

describe('reviewed administrative coverage',()=>{
  const pt={country:'country:PT',region:'region:nuts:PT11'},es={country:'country:ES',region:null};
  const review=(recordId:string,status:'ASSIGNED'|'MIXED'|'UNKNOWN',members:Array<{country:string;region:string|null}>,serial:number)=>({
    version:1 as const,revision:1,recordId,status,members,original:'1'.repeat(64),assessment:'2'.repeat(64),
    sourceId:'11111111-1111-4111-8111-111111111111',request:'22222222-2222-4222-8222-22222222222'+serial,citation:'Test atlas'});
  const decisions=(located:boolean)=>{
    const rows=[record('root','REGION',located?[-9.43,38.78]:null),
      record('area','AREA',null,'root'),record('sector','SECTOR',null,'area'),
      record('rock','BOULDER',located?null:[-9.43,38.78],'sector'),record('problem','PROBLEM',null,'rock'),
      record('exception','AREA',[-9.43,38.78],'root'),record('other','SECTOR',null,'exception'),
      record('uncertain','AREA',[-9.43,38.78],'root'),record('hidden','SECTOR',null,'uncertain')];
    const findings=[review('root','MIXED',[pt,es],1),review('exception','ASSIGNED',[pt],2),review('uncertain','UNKNOWN',[],3)];
    return new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z',
      administrative:findings.find(d=>d.recordId===record.id)})),new Map([['region:alias','exception']]),'8');
  };
  it('keeps an entirely unlocated parent as context for independently assigned children',async()=>{
    const root=review('root','UNKNOWN',[],1),first=review('first','ASSIGNED',[pt],2),second=review('second','ASSIGNED',[es],3);
    const rows=[record('root','REGION',null),record('first','AREA',null,'root'),
      record('second','AREA',null,'root'),record('child','SECTOR',null,'first')];
    const value=new ClimbingExplorerIndex(rows.map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z',
      administrative:[root,first,second].find(d=>d.recordId===record.id)})),new Map(),'9');
    const query={within:pt.region};
    expect(await ids(value,query)).toEqual(['child','first']);
    expect(await ids(value,{within:es.country})).toEqual(['second']);
    const tree=await explorerPage(value,{...query,outline:true});
    expect(tree.items).toMatchObject([{id:'root',geometry:null,extent:null,details:{administrative:root,
      administrativeScopes:[{recordId:first.recordId,request:first.request,members:first.members,bounds:null}]}}]);
    for(const result of [await explorerSnapshot(value,query),await explorerExportPage(value,query)]){
      expect(result.items.map(i=>i.id)).toEqual(['child','first','root']);
      expect(result.items.map(i=>i.details.administrative)).toEqual([first,first,root]);
      expect(result.items.every(i=>!i.geometry&&!i.extent)).toBe(true);
    }
  });
  for(const located of [true,false])it('applies signed exceptions before district pagination and download, located root '+located,async()=>{
    const value=decisions(located),query={within:'country:ES'};
    expect(await ids(value,query)).toEqual(['area','problem','rock','root','sector']);
    expect(await ids(value,{within:'region:nuts:PT11',kind:'SECTOR'})).toEqual(['other','sector']);
    expect(await ids(value,{within:'region:nuts:PT1A'})).toEqual([]);
    expect(await ids(value,{within:'country:PT',kind:'AREA'})).toEqual(['area','exception']);
    expect(await ids(value,{within:'country:ES',offset:1,limit:2})).toEqual(['problem','rock']);
    expect(await explorerPage(value,{...query,outline:true,discipline:'BOULDERING'})).toMatchObject({matches:1,items:[{id:'root'}]});
    expect(await explorerPage(value,{...query,group:'SECTOR',discipline:'BOULDERING'})).toMatchObject({matches:1,items:[{id:'sector'}]});
    const saved=await explorerSnapshot(value,query);
    expect(saved.items.map(i=>i.id)).toEqual(['area','problem','rock','root','sector']);
    expect(saved.items.find(i=>i.id==='root')?.geometry).toEqual(located?{type:'Point',coordinates:[-9.43,38.78]}:null);
    expect(saved.items.find(i=>i.id==='problem')?.details.administrative).toMatchObject({recordId:'root',members:[pt,es]});
    expect(await explorerExportPage(value,{...query,offset:2,limit:1})).toMatchObject({total:5,next:3,items:[{id:'rock'}]});
    expect((await explorerSnapshot(value,{within:'region:alias'})).items.map(i=>i.id)).toEqual(['exception','other','root']);
    expect((await explorerSnapshot(value,{...query,kind:'SECTOR',q:'other'})).items).toEqual([]);
  });
  it('distinguishes a folded path from its child decisions and scopes frames to real matching rows',async()=>{
    const value=decisions(false);
    const page=value.page({outline:true,mode:'TREE'});
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({geometry:null,details:{administrative:{recordId:'root'},administrativeScopes:[
      {recordId:'root',matches:1,mix:{BOULDERING:1},bounds:[-9.43,38.78,-9.43,38.78]},
      {recordId:'exception',matches:0,members:[pt]},{recordId:'uncertain',matches:0,members:[]}
    ]}});
    const narrower=await explorerPage(value,{within:'country:PT',kind:'SECTOR',q:'other',outline:true});
    expect(narrower.items[0]).toMatchObject({id:'root',details:{administrativeScopes:[
      {recordId:'exception',members:[pt],matches:1,bounds:null}
    ]}});
    expect(value.item('root')?.details).not.toHaveProperty('administrativeScopes');
  });
});
