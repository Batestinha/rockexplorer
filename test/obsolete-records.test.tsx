import {describe,it,expect,beforeEach} from 'vitest';
import {randomUUID} from 'node:crypto';
import {renderToStaticMarkup} from 'react-dom/server';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {ObsoleteNotice,obsoleteSourceName} from '../src/ObsoleteNotice.js';
import {UnmappedAccessCards} from '../src/AccessPresentation.js';
import {clearProducerMark,contribute,editRecord,markProducerUpdate,newHumanRecord,newSourceRecord,releaseProducerMarks,
  resolveRecordState,type Contribution,type RecordState} from '../src/climbing/record-state.js';
import {ClimbObsoleteNoticeSchema,isLegacyContribution,legacySourceId} from '../src/climbing/obsolete.js';
import {ClimbingRecordSchema,EditableRecordFieldsSchema,type ClimbingRecord,type RecordFields} from '../src/climbing/model.js';
import {shownPreferred} from '../src/climbing/access-presentation.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import {containerFootprintGeoJson} from '../src/map/container-footprints.js';
import {obsoletePresentation,setShowObsoleteRecords,showObsoleteRecords,withoutObsoleteFeatures} from '../src/map/obsolete-presentation.js';

const source='1a830d69-7f0b-40c1-b1ce-0aecfb5bd36f',producer='3f2b7d4e-5c6a-4b8e-9d0f-1a2b3c4d5e6f';
const fields=(kind:RecordFields['kind'],name:string,extra:Partial<RecordFields>={}):RecordFields=>({kind,name,description:'',parentId:null,
  visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
  spatial:{point:{type:'Point',coordinates:[-9.43,38.79]},footprint:null,horizontalUncertaintyMetres:null,precision:'APPROXIMATE',evidenceIds:[]},
  sources:[{sourceId:source,subjectId:randomUUID(),title:'Sintra bouldering guide'}],characteristics:[],media:[],establishment:[],grade:null,
  sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const legacy=(id:string,key=`climbing_ingest:${source}:${randomUUID()}`):Contribution=>({key,revision:1,withdrawn:false,fields:fields('PARKING','Place P2'),claimIds:[]});
const current=(id:string):Contribution=>({key:`rocksuite:${producer}:${id}`,revision:1,withdrawn:false,fields:fields('PARKING','Place P2'),claimIds:[]});
const LEGACY_MARK={reason:'LEGACY_PIPELINE' as const,since:'2026-11-19T21:40:00.000Z',sourceIds:[source]};
const withLegacyMark=(state:RecordState):RecordState=>{const next={...state,derivations:{...state.derivations,obsolete:LEGACY_MARK}};return {...next,record:resolveRecordState(next)};};

describe('obsolete records: the owner resolution',()=>{
  it('shows what only the retired pipeline holds as obsolete, and clears it when a current delivery contributes',()=>{
    const id=randomUUID(),state=withLegacyMark(newSourceRecord(id,legacy(id)));
    expect(state.record.obsolete).toEqual(LEGACY_MARK);
    expect(state.record.stage).not.toBe('ARCHIVED');
    const delivered=contribute(state,current(id));
    expect(delivered.record.obsolete).toBeUndefined();
    // The pass's derivation stays until the pass clears it, but it never shows while anything current holds the record.
    expect(delivered.derivations?.obsolete).toEqual(LEGACY_MARK);
  });
  it('never marks a record a person created, and keeps the mark through a person edit',()=>{
    const id=randomUUID();
    const person=withLegacyMark({...newHumanRecord(ClimbingRecordSchema.parse({id,revision:0,...fields('PARKING','Mine')})),contributions:[legacy(id)]});
    expect(person.record.obsolete).toBeUndefined();
    const marked=withLegacyMark(newSourceRecord(id,legacy(id)));
    const edited=editRecord(marked,{mutationId:randomUUID(),expectedRevision:marked.record.revision,patch:{description:'Gate closes at 20:00'},reset:[]});
    expect(edited.record.description).toBe('Gate closes at 20:00');expect(edited.record.obsolete).toEqual(LEGACY_MARK);
  });
  it('is the owner\'s alone: a source or a person cannot state it, and an archived record is retired instead',()=>{
    const id=randomUUID(),claimed={...current(id),fields:{...fields('PARKING','P'),obsolete:LEGACY_MARK}};
    expect(newSourceRecord(id,claimed).record.obsolete).toBeUndefined();
    expect(EditableRecordFieldsSchema.safeParse({...fields('PARKING','P'),obsolete:LEGACY_MARK}).success).toBe(false);
    const archived=withLegacyMark(newSourceRecord(id,{...legacy(id),fields:fields('PARKING','P',{stage:'ARCHIVED'})}));
    expect(archived.record.obsolete).toBeUndefined();
  });
  it('marks a producer announcement on the current contribution, joins repeated ones, and clears on the next delivery',()=>{
    const id=randomUUID(),key=`rocksuite:${producer}:${id}`,state=newSourceRecord(id,current(id));
    const a=markProducerUpdate(state,{key,sourceId:producer,climbId:'climb-a',producerGeneration:'g1',detail:'Access reading v3',issuedAt:'2026-11-19T22:00:00+01:00'});
    expect(a.record.obsolete).toEqual({reason:'PRODUCER_UPDATE',since:'2026-11-19T21:00:00.000Z',sourceIds:[producer],producerGeneration:'g1',detail:'Access reading v3'});
    expect(markProducerUpdate(a,{key,sourceId:producer,climbId:'climb-a',producerGeneration:'g1',detail:'Access reading v3',issuedAt:'2026-11-19T21:00:00Z'})).toBe(a);
    const b=markProducerUpdate(a,{key,sourceId:producer,climbId:'climb-b',producerGeneration:'g2',detail:'Parking check',issuedAt:'2026-11-19T23:00:00Z'});
    expect(b.producerMarks).toEqual([expect.objectContaining({climbIds:['climb-a','climb-b'],producerGeneration:'g2',since:'2026-11-19T21:00:00.000Z'})]);
    expect(b.record.obsolete).toMatchObject({producerGeneration:'g2',detail:'Parking check',since:'2026-11-19T21:00:00.000Z'});
    // One climb answering leaves the other's mark; both answering clears it.
    const one=releaseProducerMarks(b,'climb-a');expect(one.record.obsolete).toBeDefined();
    expect(releaseProducerMarks(one,'climb-b').record.obsolete).toBeUndefined();
    expect(releaseProducerMarks(one,'climb-b').producerMarks).toBeUndefined();
    // A delivery carrying the record clears it outright, whoever marked it.
    expect(clearProducerMark(b,key).record.obsolete).toBeUndefined();
    expect(releaseProducerMarks(state,'climb-a')).toBe(state);expect(clearProducerMark(state,key)).toBe(state);
  });
  it('marks nothing a producer does not hold, and lets any other current contribution keep the record current',()=>{
    const id=randomUUID(),state=newSourceRecord(id,legacy(id));
    expect(markProducerUpdate(state,{key:`rocksuite:${producer}:${id}`,sourceId:producer,climbId:'c',producerGeneration:'g1',detail:'x',issuedAt:'2026-11-19T21:00:00Z'})).toBe(state);
    const both=contribute(contribute(state,current(id)),{...current(id),key:`facility:${randomUUID()}`});
    const marked=markProducerUpdate(both,{key:`rocksuite:${producer}:${id}`,sourceId:producer,climbId:'c',producerGeneration:'g1',detail:'x',issuedAt:'2026-11-19T21:00:00Z'});
    expect(marked.producerMarks).toHaveLength(1);expect(marked.record.obsolete).toBeUndefined();
  });
  it('reads the retired pipeline\'s keys and their sources',()=>{
    for(const key of [`climbing_ingest:${source}:x`,`source_access:climbing_ingest:${source}:x`,`source_topology:climbing_ingest:${source}:x`])
      {expect(isLegacyContribution(key)).toBe(true);expect(legacySourceId({key,fields:{sources:[]}})).toBe(source);}
    expect(isLegacyContribution(`rocksuite:${producer}:x`)).toBe(false);expect(isLegacyContribution('reviewed-facilities:x')).toBe(false);
  });
});

describe('rocksuite.climb-obsolete.v1',()=>{
  const notice={contract:'rocksuite.climb-obsolete.v1',schemaVersion:1,sourceId:producer,climbIds:[randomUUID()],producerGeneration:'engine-2026.11.20:access-v3',
    reason:'  Access reading v3  ',issuedAt:'2026-11-19T21:50:00Z'};
  it('accepts the agreed shape and trims the reason',()=>{
    expect(ClimbObsoleteNoticeSchema.parse(notice).reason).toBe('Access reading v3');
  });
  it('refuses duplicates, empty or oversized batches, odd generations and unknown fields',()=>{
    const id=randomUUID();
    for(const bad of [{...notice,climbIds:[id,id]},{...notice,climbIds:[]},{...notice,climbIds:Array.from({length:1001},()=>randomUUID())},
      {...notice,producerGeneration:'has space'},{...notice,producerGeneration:'x'.repeat(65)},{...notice,reason:' '},{...notice,reason:'x'.repeat(201)},
      {...notice,issuedAt:'yesterday'},{...notice,extra:true}])expect(ClimbObsoleteNoticeSchema.safeParse(bad).success).toBe(false);
  });
});

describe('obsolete records: presentation',()=>{
  // A complete approach has exactly one owning sector.
  const record=(extra:Partial<ClimbingRecord>={}):ClimbingRecord=>ClimbingRecordSchema.parse({id:randomUUID(),revision:1,
    ...fields('APPROACH','Monte Rodel approach',{sectorId:randomUUID()}),...extra});
  it('never draws an obsolete approach as preferred',()=>{
    const preference={preferred:true,tier:1,revision:1};
    expect(shownPreferred(record({approachPreference:preference}))).toBe(true);
    expect(shownPreferred(record({approachPreference:preference,obsolete:LEGACY_MARK}))).toBe(false);
  });
  it('draws an obsolete line grey-labelled and never preferred, distinct from an Unverified connector',()=>{
    const line={id:'a',name:'Trilho',coordinates:[[0,0],[1,0],[2,0]] as [number,number][],connectorRanges:[[1,2]] as [number,number][],
      unverifiedRanges:[[1,2]] as [number,number][],preferred:true,obsolete:true};
    const features=accessLineFeatures(line,'Unverified','Obsolete');
    expect(features.map(f=>f.properties)).toEqual([expect.objectContaining({obsolete:true,preferred:false,connector:false,label:'Trilho · Obsolete'}),
      expect.objectContaining({obsolete:true,preferred:false,connector:true,unverified:true,label:'Unverified'})]);
    expect(accessLineFeatures({...line,obsolete:false}).every(f=>f.properties?.obsolete===undefined)).toBe(true);
  });
  it('greys an obsolete border and leaves its children alone',()=>{
    const square={type:'Polygon' as const,coordinates:[[[0,0],[1,0],[1,1],[0,1],[0,0]]] as [number,number][][]};
    const collection=containerFootprintGeoJson([],undefined,[
      {placeId:'area',name:'Monte Rodel',kind:'AREA',border:square,obsolete:true,active:false,interactive:true},
      {placeId:'sector',name:'Current sector',kind:'SECTOR',border:square,active:false,interactive:true}]);
    const byId=new Map(collection.features.map(f=>[f.properties!.id,f.properties!]));
    expect(byId.get('area')).toMatchObject({color:obsoletePresentation.color,obsolete:true});
    expect(byId.get('sector')!.obsolete).toBeUndefined();expect(byId.get('sector')!.color).not.toBe(obsoletePresentation.color);
    // A search area's drawn boundary greys the same way as before.
    const [drawn]=containerFootprintGeoJson([{place:{placeId:'q',parentPlaceId:null,name:'Search',kind:'SEARCH_AREA',footprint:square,obsolete:true},active:false,interactive:true}]).features;
    expect(drawn!.properties).toMatchObject({color:obsoletePresentation.color,obsolete:true});
  });
  it('shows obsolete records by default and hides them only when the person chooses to',()=>{
    setShowObsoleteRecords(true);expect(showObsoleteRecords()).toBe(true);
    const collection={type:'FeatureCollection' as const,features:[{type:'Feature' as const,geometry:null,properties:{id:'a',obsolete:true}},
      {type:'Feature' as const,geometry:null,properties:{id:'b'}}]};
    setShowObsoleteRecords(false);expect(showObsoleteRecords()).toBe(false);
    expect(withoutObsoleteFeatures(collection).features.map(f=>f.properties.id)).toEqual(['b']);
    setShowObsoleteRecords(true);
  });
  it('names the source and the date in the banner, in both languages',()=>{
    const marked=record({obsolete:LEGACY_MARK});
    expect(obsoleteSourceName(marked)).toBe('Sintra bouldering guide');
    const html=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><ObsoleteNotice record={marked}/></ExplorerProvider>);
    expect(html).toContain('Obsolete: awaiting an update from Sintra bouldering guide');
    expect(html).toContain('Read by the retired import pipeline');expect(html).toContain('19 Nov 2026');
    const announced=record({obsolete:{reason:'PRODUCER_UPDATE',since:'2026-11-19T21:00:00.000Z',sourceIds:['unknown'],producerGeneration:'g1',detail:'Access reading v3'}});
    const text=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><ObsoleteNotice record={announced}/></ExplorerProvider>);
    expect(text).toContain('awaiting an update from Rockingest');expect(text).toContain('Access reading v3');
    expect(renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><ObsoleteNotice record={record()}/></ExplorerProvider>)).toBe('');
  });
  it('opens a text-only approach\'s card with the banner, and only that card',()=>{
    const sector=randomUUID(),html=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><UnmappedAccessCards access={{parkings:[],approaches:[
      {id:randomUUID(),name:'From Place P2',notes:'Follow the forest track.',sources:[],sectorId:sector,parkingId:null,obsolete:LEGACY_MARK},
      {id:randomUUID(),name:'Current approach',notes:'',sources:[],sectorId:sector,parkingId:null}]}}/></ExplorerProvider>);
    expect(html.match(/Obsolete: awaiting an update from Rockingest/gu)).toHaveLength(1);
    expect(html.indexOf('Obsolete: awaiting')).toBeLessThan(html.indexOf('Current approach'));
    expect(html.match(/data-obsolete="true"/gu)).toHaveLength(1);
  });
  beforeEach(()=>setShowObsoleteRecords(true));
});
