import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {FacilityDetails} from '../src/FacilityDetails.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {placesLegendGroup} from '../src/legend-content.js';
import {PlaceSymbol} from '../src/PlaceSymbol.js';
import {facilityCreationRecord} from '../src/climbing/facility-command.js';
import {emptyFacility,FacilityDetailsSchema,facilityVerification} from '../src/climbing/facility.js';
import {ClimbingRecordSchema,assertClimbingGraph} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,matchesClimbingFilters} from '../src/climbing/explorer.js';
import {contribute,newSourceRecord,editRecord} from '../src/climbing/record-state.js';
import {learningEligibility,cliffLearningEligibility} from '../src/climbing/learning.js';
import {placeArtwork} from '../src/map/place-artwork.js';
import {buildMapNodesV1} from '../src/map/hierarchy.js';
import {protectionGearGeometry,protectionGearOutlines,protectionGearSvg} from '../src/map/protection-gear.js';
import {FacilityImportSchema,planFacilityImport,osmFacilityCandidate} from '../src/climbing/facility-import.js';
import {readFileSync} from 'node:fs';

const gym=()=>({...facilityCreationRecord('trama','Trama Plural'),visibility:'PUBLIC' as const,
 facility:{...emptyFacility(),status:'OPEN' as const,access:'PUBLIC' as const,bouldering:true,lead:false,topRope:false,autoBelay:false,boards:['KILTER','TENSION_2'] as Array<'KILTER'|'TENSION_2'>,
  address:'Rua Abade Faria 28F, Lisboa',verifiedAt:'2026-11-12T00:00:00Z'}});
describe('public climbing facilities',()=>{
 it('makes verification due three calendar months after the newest one, including short months',()=>{
  expect(facilityVerification(emptyFacility())).toEqual({dueAt:null,due:true});
  expect(facilityVerification(gym().facility,new Date('2027-02-11T23:59:59Z'))).toEqual({dueAt:'2027-02-12T00:00:00.000Z',due:false});
  expect(facilityVerification(gym().facility,new Date('2027-02-12T00:00:00Z')).due).toBe(true);
  expect(facilityVerification({...gym().facility,verifiedAt:'2027-11-30T12:00:00Z'}).dueAt).toBe('2028-02-29T12:00:00.000Z');
  expect(facilityVerification({...gym().facility,verifiedAt:'2026-11-30T12:00:00Z'}).dueAt).toBe('2027-02-28T12:00:00.000Z');
  const fetched={...gym().facility,references:[{url:'https://example.com',checkedAt:'2027-02-12T01:00:00Z',note:''}]};
  expect(facilityVerification(fetched,new Date('2027-02-12T01:00:00Z')).due).toBe(true);
 });
 it('imports every directory record publicly while retaining uncertain facility access',()=>{
  const manifest=FacilityImportSchema.parse(JSON.parse(readFileSync(new URL('../data/facilities/portugal-2026-11-12.json',import.meta.url),'utf8')));
  expect(manifest.entries).toHaveLength(32);expect(manifest.entries.filter(e=>e.record.visibility==='PUBLIC')).toHaveLength(32);
  const plan=planFacilityImport(manifest,new Map(),new Map()),trama=plan.entries.find(e=>e.name.startsWith('Trama'))!;
  expect(trama.after.record.facility).toMatchObject({boards:['KILTER','TENSION_2'],bouldering:true,lead:false,topRope:false,autoBelay:false});
  const existing=new Map(plan.entries.map(e=>[e.id,e.after])),aliases=new Map(plan.entries.flatMap(e=>e.aliases.map(a=>[a,e.id] as const)));
  expect(planFacilityImport(manifest,existing,aliases).entries.every(e=>e.outcome==='UNCHANGED')).toBe(true);
  aliases.set(trama.aliases[0]!,'another-venue');expect(()=>planFacilityImport(manifest,existing,aliases)).toThrow(/another venue/);
 });
 it('treats semicolon OSM sport tags as candidates, excluding natural rocks',()=>{
  expect(osmFacilityCandidate({sport:'fitness;climbing',leisure:'sports_centre'})).toBe(true);
  expect(osmFacilityCandidate({sport:'climbing',indoor:'yes',access:'private'})).toBe(true);
  expect(osmFacilityCandidate({sport:'climbing',natural:'cliff'})).toBe(false);
  expect(osmFacilityCandidate({leisure:'fitness_centre'})).toBe(false);
 });
 it('has a standalone identity with no natural sector or learning eligibility',()=>{
  const record=ClimbingRecordSchema.parse(gym());expect(()=>assertClimbingGraph([record])).not.toThrow();
  expect(learningEligibility(record)).toMatchObject({eligible:false,reason:'NOT_PHYSICAL'});
  expect(cliffLearningEligibility(record)).toMatchObject({eligible:false,reason:'NOT_PHYSICAL'});
  expect(()=>ClimbingRecordSchema.parse({...record,kind:'BOULDER'})).toThrow();
 });
 it('keeps access, operating state and unknown capabilities distinct',()=>{
  const r=gym();expect(ClimbingRecordSchema.parse({...r,facility:{...r.facility,access:'PRIVATE'}}).facility?.access).toBe('PRIVATE');
  expect(ClimbingRecordSchema.parse({...r,facility:{...r.facility,status:'PLANNED'}}).facility?.status).toBe('PLANNED');
  expect(ClimbingRecordSchema.parse({...r,facility:emptyFacility()}).facility?.lead).toBeNull();
  expect(()=>FacilityDetailsSchema.parse({...r.facility,bouldering:false})).toThrow();
 });
 it('preserves corrections and permanent identity across directory refresh and withdrawal',()=>{
  const {id,revision,...fields}=gym(),first={key:'reviewed:trama',revision:1,withdrawn:false,fields,claimIds:[]};
  const source=newSourceRecord(id,first),corrected=editRecord(source,{mutationId:'00000000-0000-4000-8000-000000000001',expectedRevision:source.record.revision,patch:{facility:{...fields.facility,openingHours:'By booking'}},reset:[]});
  const refreshed=contribute(corrected,{...first,revision:2,fields:{...fields,name:'Trama – Climbing, Café & Culture'}});
  expect(refreshed.record.id).toBe(id);expect(refreshed.record.facility?.openingHours).toBe('By booking');
  const withdrawn=contribute(source,{...first,revision:2,withdrawn:true});expect(withdrawn.record.stage).toBe('ARCHIVED');
 });
 it('finds the venue by board or address and keeps metadata in offline snapshots',()=>{
  const record=gym(),index=new ClimbingExplorerIndex([{record,updatedAt:'2026-11-12T00:00:00Z'}],new Map(),'1');
  for(const q of ['Trama','Tension Board 2','Abade Faria'])expect(index.page({q}).items.map(i=>i.id)).toEqual(['trama']);
  expect(index.page({facilityBoard:'KILTER'}).total).toBe(1);expect(index.page({facilityClimbing:'ROPED'}).total).toBe(0);
  const item=index.snapshot({kind:'CLIMBING_FACILITY'}).items[0]!;expect(item.details.facility).toEqual(record.facility);
  expect(matchesClimbingFilters(item,{facilityBoard:'TENSION_2'})).toBe(true);
 });
 it('uses the correct gear without inventing an unknown activity',()=>{
  const base={kind:'CLIMBING_FACILITY' as const,facility:emptyFacility()};
  expect(placeArtwork(base)).toBe('CLIMBING_FACILITY');
  expect(placeArtwork({...base,facility:gym().facility})).toBe('GYM_BOULDERING');
  expect(placeArtwork({...base,facility:{...base.facility,topRope:true}})).toBe('GYM_ROPED');
  expect(placeArtwork({...base,facility:{...gym().facility,lead:true}})).toBe('GYM_MIXED');
  // The glyphs are outlined, never set on a white pill, and large enough to read (user, 2026-11-12).
  for(const svg of Object.values(protectionGearSvg)){expect(svg).not.toMatch(/<rect[^>]*rx="18.8"/u);expect(svg).toMatch(/viewBox="0 0 \d+ \d+"/u);}
  expect(protectionGearOutlines.map(outline=>outline.color)).toEqual(['#263443','#ffffff']);
  expect(protectionGearGeometry.height).toBeGreaterThanOrEqual(20);expect(protectionGearGeometry.width).toBeGreaterThanOrEqual(20);
 });
 it('keeps a gym visible independently of a closed geographic parent without double counting it',()=>{
  const places=[{placeId:'region',parentPlaceId:null,name:'Lisboa',kind:'REGION' as const,labelPoint:{coordinates:[-9.1,38.7] as [number,number]}},
   {placeId:'trama',parentPlaceId:'region',name:'Trama',kind:'CLIMBING_FACILITY' as const,labelPoint:{coordinates:[-9.13,38.74] as [number,number]},facility:gym().facility}];
  for(const zoom of [7,15,20]){
   const nodes=buildMapNodesV1(places,zoom);
   expect(nodes.map(n=>n.key)).toEqual(['place:region','place:trama']);
   expect(nodes.find(n=>n.key==='place:region')).toMatchObject({underlyingPlaceCount:1,children:[]});
   expect(nodes.find(n=>n.key==='place:trama')).toMatchObject({underlyingPlaceCount:1,nextExpansionZoom:null});
  }
 });
 it.each([['en-GB','Climbing Gym'],['pt-PT','Rocódromo']])('shares the label and details in %s',(locale,label)=>{
  const record=gym(),html=renderToStaticMarkup(<ExplorerProvider locale={locale} t={key=>key}>{placesLegendGroup({kinds:['CLIMBING_FACILITY']}).body}<FacilityDetails item={{kind:record.kind,details:{facility:record.facility}}}/></ExplorerProvider>);
  expect(html).toContain(label);expect(html).toContain('Kilter Board');expect(html).toContain('Tension Board 2');
 });
});
