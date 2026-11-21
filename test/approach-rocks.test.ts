import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {newHumanRecord,replaceRecordReferences} from '../src/climbing/record-state.js';
import {approachesForRock} from '../src/climbing/approach-rocks.js';

// 2.10.0 (e7 2026-11-21): an approach may name the rocks it reaches (Espinhaço: "Acesso Baieta" → rock Baieta).
const point=(x:number,y:number)=>({type:'Point' as const,coordinates:[x,y] as [number,number]});
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Record<string,unknown>={}):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,name:id,description:'',parentId,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],
    media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
}
const placed=(x:number,y:number)=>({spatial:{point:point(x,y),footprint:null,precision:'APPROXIMATE',horizontalUncertaintyMetres:20,evidenceIds:[]}});
// Espinhaço's shape: the walks are parented beside the sector (its area), name the sector, and lead to its rocks.
function espinhaco(rockIds:string[],extra:ClimbingRecord[]=[]){
  return [record('region','REGION',null),record('forte','AREA','region'),record('espinhaco','SECTOR','forte'),record('other','SECTOR','forte'),
    record('baieta','CLIFF','espinhaco',placed(-9.4935,38.7690)),record('forca','CLIFF','espinhaco',placed(-9.4930,38.7702)),
    record('elsewhere','CLIFF','other',placed(-9.49,38.77)),
    record('walk','PATH_SEGMENT','forte',{line:{type:'LineString',coordinates:[[-9.495,38.768],[-9.4936,38.7689]]}}),
    record('acesso-baieta','APPROACH','forte',{sectorId:'espinhaco',segmentIds:['walk'],rockIds}),...extra];
}
describe('the rocks an approach reaches',()=>{
  it('belongs to approaches only, each rock once',()=>{
    expect(()=>record('b','BOULDER','s',{rockIds:['x']})).toThrow(/Only an approach names the rocks/u);
    expect(()=>record('a','APPROACH','area',{sectorId:'s',rockIds:['x','x']})).toThrow(/each rock it reaches once/u);
    expect(record('a','APPROACH','area',{sectorId:'s'}).rockIds).toBeUndefined();
  });
  it('accepts the rocks of the walk\'s own sector, with the walk parented on the area (Espinhaço)',()=>{
    expect(()=>assertClimbingGraph(espinhaco(['baieta']))).not.toThrow();
    expect(()=>assertClimbingGraph(espinhaco(['baieta','forca']))).not.toThrow();
  });
  it('refuses a rock of another sector, a missing record, and a record that is not a rock',()=>{
    expect(()=>assertClimbingGraph(espinhaco(['elsewhere']))).toThrow(/only the rocks of its own sector: elsewhere/u);
    expect(()=>assertClimbingGraph(espinhaco(['nowhere']))).toThrow(/Missing or invalid climbing relationship: nowhere/u);
    expect(()=>assertClimbingGraph(espinhaco(['espinhaco']))).toThrow(/needs BOULDER or CLIFF/u);
  });
  it('keeps naming a rock that was archived since (history), wherever it now stands',()=>{
    const gone=record('moved','CLIFF','other',{...placed(-9.49,38.77),stage:'ARCHIVED'});
    expect(()=>assertClimbingGraph(espinhaco(['baieta','moved'],[gone]))).not.toThrow();
  });
  it('follows a merge of the rock it names',()=>{
    const state=newHumanRecord(record('acesso','APPROACH','forte',{sectorId:'espinhaco',rockIds:['baieta-old','forca']}));
    expect(replaceRecordReferences(state,'baieta-old','baieta').corrections.rockIds).toEqual(['baieta','forca']);
  });
  it('lists first the walks that reach a climb\'s own rock, then the sector\'s others, in order',()=>{
    const walks=[{id:'a'},{id:'b',rockIds:['forca']},{id:'c',rockIds:['baieta']},{id:'d',rockIds:['baieta','forca']}];
    expect(approachesForRock(walks,'baieta').map(w=>w.id)).toEqual(['c','d','a','b']);
    expect(approachesForRock(walks,null).map(w=>w.id)).toEqual(['a','b','c','d']);
    expect(approachesForRock(walks,'nowhere').map(w=>w.id)).toEqual(['a','b','c','d']);
  });
});
