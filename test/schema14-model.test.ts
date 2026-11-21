import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {groupProblemVariants} from '../src/climbing/problem-variants.js';
import {climbingCharacteristicAppliesTo} from '../src/climbing/characteristic-registry.js';
import {validateCoreSourceClaim} from '../src/climbing/source-claims.js';

const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({
  id,revision:1,kind,name:id,description:'',parentId,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],
  media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const place=()=>[record('region','REGION',null),record('area','AREA','region'),record('sector','SECTOR','area'),
  record('boulder','BOULDER','sector'),record('other','BOULDER','sector'),record('main','PROBLEM','boulder')];

describe('problem variants',()=>{
  it('links a stand start to its main problem on the same boulder',()=>{
    expect(()=>assertClimbingGraph([...place(),record('stand','PROBLEM','boulder',{variantOfId:'main'})])).not.toThrow();
  });
  it('refuses a variant on another boulder, of itself, of a non-problem, or of another variant',()=>{
    expect(()=>assertClimbingGraph([...place(),record('stand','PROBLEM','other',{variantOfId:'main'})])).toThrow(/same boulder/u);
    expect(()=>record('self','PROBLEM','boulder',{variantOfId:'self'})).toThrow(/itself/u);
    expect(()=>record('rock','BOULDER','sector',{variantOfId:'main'})).toThrow(/Only a problem/u);
    expect(()=>assertClimbingGraph([...place(),record('stand','PROBLEM','boulder',{variantOfId:'main'}),
      record('deeper','PROBLEM','boulder',{variantOfId:'stand'})])).toThrow(/not to another variant/u);
  });
  it('lists each variant right after its main problem, keeping the list order otherwise',()=>{
    const rows=[{id:'b'},{id:'b-stand',variantOfId:'b'},{id:'a'},{id:'a-exit',variantOfId:'a'},{id:'orphan',variantOfId:'gone'}];
    const ordered=[rows[2]!,rows[1]!,rows[0]!,rows[4]!,rows[3]!];
    expect(groupProblemVariants(ordered).map(r=>[r.problem.id,r.variant])).toEqual([['a',false],['a-exit',true],['b',false],['b-stand',true],['orphan',false]]);
  });
  it('accepts the source variant claim on problems only',()=>{
    const claim={schemaVersion:1,mainSourceSubjectId:'main-subject',qualifier:'stand start',printed:'7a+ de pé'};
    expect(()=>validateCoreSourceClaim('problem','source_variant_of',claim)).not.toThrow();
    expect(()=>validateCoreSourceClaim('boulder','source_variant_of',claim)).toThrow();
    // As delivered in production: some claims print no sentence.
    expect(()=>validateCoreSourceClaim('problem','source_variant_of',{...claim,printed:null})).not.toThrow();
  });
});
describe('sit start and traverse',()=>{
  it('apply to problems only',()=>{
    expect(climbingCharacteristicAppliesTo('SIT_START','PROBLEM')).toBe(true);
    expect(climbingCharacteristicAppliesTo('TRAVERSE','PROBLEM')).toBe(true);
    expect(climbingCharacteristicAppliesTo('SIT_START','BOULDER')).toBe(false);
    expect(()=>record('p','PROBLEM','boulder',{characteristics:[{key:'SIT_START',valueSchemaVersion:1,value:{}}]})).not.toThrow();
  });
});
describe('guide maps on places',()=>{
  const source=(role:'PAGE'|'FIGURE',mapId='map-1')=>({sourceId:'11111111-1111-4111-8111-111111111111',sourceDocumentId:'22222222-2222-4222-8222-222222222222',
    mapId,page:24,role,crop:role==='FIGURE'?[0.1,0.3,0.8,0.5] as [number,number,number,number]:null,order:0});
  const map=(role:'PAGE'|'FIGURE',mapId='map-1')=>({id:role+mapId,kind:'SOURCE_MAP' as const,assetId:role+mapId,revision:1,problemIds:[],provider:'CATALOG' as const,
    status:'READY' as const,sha256:'a'.repeat(64),byteSize:10,mimeType:'image/jpeg',attribution:'Guia da Penoita, p. 24 (original guide map)',source:source(role,mapId)});
  it('keeps a guide map as its page and its cropped figure on a sector',()=>{
    expect(record('s','SECTOR','area',{media:[map('PAGE'),map('FIGURE')]}).media.map(m=>m.source!.role)).toEqual(['PAGE','FIGURE']);
    expect(()=>record('s','SECTOR','area',{media:[map('PAGE')]})).not.toThrow();
  });
  it('refuses a map without its page image, a figure without a crop, on a boulder, or from another provider',()=>{
    expect(()=>record('s','SECTOR','area',{media:[map('FIGURE')]})).toThrow(/every consecutive original page/u);
    // 2.8.7: the refusal names the figure, its map and the pages, and points at the figure (Altos Picos, 2026-11-21).
    expect(()=>record('s','SECTOR','area',{media:[map('PAGE'),{...map('PAGE'),id:'PAGEmap-1b'},map('FIGURE')]}))
      .toThrow(/every consecutive original page exactly once: FIGUREmap-1 \(map map-1\) pages \[24,24\] figure page 24/u);
    expect(()=>record('s','SECTOR','area',{media:[{...map('FIGURE'),source:{...source('FIGURE'),crop:null}},map('PAGE')]})).toThrow(/requires a crop or joined originals/u);
    expect(()=>record('b','BOULDER','sector',{media:[map('PAGE')]})).toThrow(/region, area or sector/u);
    expect(()=>record('s','SECTOR','area',{media:[{...map('PAGE'),provider:'ROCKDEV'}]})).toThrow(/catalog/u);
    expect(record('s','SECTOR','area',{media:['a','b','c','d'].map(id=>map('PAGE',id))}).media).toHaveLength(4);
    expect(record('r','REGION',null,{media:[map('PAGE')]}).media).toHaveLength(1);
    const {source:_s,...photo}=map('PAGE');
    expect(()=>record('s','SECTOR','area',{media:[{...photo,kind:'PHOTO',source:source('PAGE')}]})).toThrow(/Only a source map/u);
  });
});
describe('a withdrawal for a record the owner never had',()=>{
  it('is a typed permanent refusal naming the record and the contribution',async()=>{
    const {newSourceRecord,WithdrawalWithoutRecord}=await import('../src/climbing/record-state.js');
    const {id:_i,revision:_r,...fields}=record('p','PROBLEM','boulder');
    let error:unknown;try{newSourceRecord('p',{key:'climbing_ingest:source:subject',revision:1,withdrawn:true,fields,claimIds:[]});}catch(e){error=e;}
    expect(error).toBeInstanceOf(WithdrawalWithoutRecord);
    expect(error).toMatchObject({recordId:'p',contributionKey:'climbing_ingest:source:subject'});
  });
});
describe('a stored terminal that no longer fits its segments',()=>{
  it('is not shown, so re-resolving the approach never fails a write; the walk is drawn whole',async()=>{
    const {resolveRecordState}=await import('../src/climbing/record-state.js');
    const {id:_i,revision:_r,...fields}=record('a','APPROACH','area',{sectorId:'sector',segmentIds:['only']});
    const state={record:{...record('a','APPROACH','area',{sectorId:'sector',segmentIds:['only']}),revision:3},createdByHuman:false,
      contributions:[{key:'source:a',revision:1,withdrawn:false,fields,claimIds:[]}],corrections:{},
      derivations:{approachTerminal:{outcome:'CROSSED' as const,cut:{segment:1,at:[0,0] as [number,number]},extensionId:null,route:null,gapMetres:null,outlineSha256:'a'.repeat(64)}}};
    const resolved=resolveRecordState(state);
    expect(resolved.approachTerminal).toBeUndefined();expect(resolved.segmentIds).toEqual(['only']);
  });
});
describe('guide maps from several merged source places',()=>{
  it('preserves all original maps from merged source places',async()=>{
    const {resolveRecordState}=await import('../src/climbing/record-state.js');
    const map=(n:number)=>({id:'m'+n,kind:'SOURCE_MAP' as const,assetId:'m'+n,revision:1,problemIds:[],provider:'CATALOG' as const,status:'READY' as const,
      sha256:'a'.repeat(64),byteSize:10,mimeType:'image/jpeg',attribution:'Guide, p. '+n,
      source:{sourceId:'11111111-1111-4111-8111-111111111111',sourceDocumentId:'22222222-2222-4222-8222-222222222222',mapId:'map-'+n,page:n,role:'PAGE' as const,crop:null,order:0}});
    const base=record('s','SECTOR','area'),{id:_i,revision:_r,...fields}=base;
    const state={record:{...base,revision:1},createdByHuman:false,contributions:[{key:'source:s',revision:1,withdrawn:false,fields,claimIds:[]}],corrections:{},
      providerMedia:[1,2,3,4].map(n=>({provider:'CATALOG' as const,placeId:'s',revision:String(n),assetIds:['m'+n],media:[map(n)]}))};
    const resolved=resolveRecordState(state);
    expect(resolved.media.map(m=>m.source!.mapId)).toEqual(['map-1','map-2','map-3','map-4']);
  });
});
