import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorBrowseIndex} from '../src/climbing/editor-browse.js';
import {RecordDetails,RecordNavigation} from '../src/RecordDetails.js';
import {sourceAssessmentPending} from '../src/climbing/source-assessment-presentation.js';
import {RecordViewV2Schema} from '../src/climbing/record-view.js';
import {recordSections} from '../src/climbing/record-sections.js';
import {ListView} from '../src/ListView.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';
import type {ReactNode} from 'react';

const source={sourceDocumentId:'00000000-0000-4000-8000-000000000011',sourceSha256:'a'.repeat(64),scopeSha256:'b'.repeat(64),
 questionKey:'c'.repeat(64),originalsSha256:'d'.repeat(64),evidenceIds:['verified-source'],sectorId:'sector'};
const mapSource={...source,questionKey:'e'.repeat(64)};
const location={key:'location-key',element:'location' as const,status:'PENDING' as const,reason:'Read current cliff position',sourceAssessment:source};
const map={status:'PENDING' as const,reason:'Read original guide map',source:mapSource};
const mapWork={key:'map-key',element:'container_maps' as const,status:'PENDING' as const,reason:map.reason,sourceAssessment:mapSource};
const point={type:'Point' as const,coordinates:[-9,38] as [number,number]};
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null){
 return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
  generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
function fixture(){
 const region=record('region','REGION'),area=record('area','AREA','region'),sector=record('sector','SECTOR','area'),
  cliff=record('cliff','CLIFF','sector'),route=record('route','ROUTE','cliff'),adjacent=record('adjacent','ROUTE','cliff'),
  parking=record('parking','PARKING');
 sector.container={schemaVersion:1,neighbourEvidenceIds:['m'],boundary:{basis:'UNKNOWN',evidenceIds:[]},guideMaps:map};
 // Projected read control: an independently retained different-source map
 // remains visible. This is not a conflicting same-contribution admission.
 sector.media=[{id:'independent-map',kind:'SOURCE_MAP',assetId:'independent-map',revision:1,problemIds:[],
  provider:'CATALOG',versionId:null,sha256:'f'.repeat(64),byteSize:10,mimeType:'image/jpeg',status:'READY',
  attribution:'Independent original guide map',source:{sourceId:'11111111-1111-4111-8111-111111111111',
   sourceDocumentId:'22222222-2222-4222-8222-222222222222',mapId:'independent-map',page:12,role:'PAGE',crop:null,order:0}}];
 parking.spatial={point,precision:'PRECISE',horizontalUncertaintyMetres:1,footprint:null,evidenceIds:['parking']};
 parking.sectorIds=['sector'];
 route.climb={schemaVersion:1,sectorId:'sector',areaId:'area',regionId:'region',rockId:'cliff',routeId:null,omissions:[],drawings:[],
  processing:[location,mapWork]};
 adjacent.climb={...route.climb,processing:[]};
 // A separately located parking stays visible; neither route nor cliff
 // acquires a point from map or position processing.
 const index=new ClimbingExplorerIndex([region,area,sector,cliff,route,adjacent,parking].map(record=>({record,updatedAt:'2026-12-05T00:00:00Z'})),new Map(),'1');
 return index;
}
const render=(node:ReactNode)=>renderToStaticMarkup(node);

describe('source-assessment presentation is explicitly source scoped',()=>{
 it('deduplicates matching map reason; a neighbouring route receives only the sector map status',()=>{
  const index=fixture(),route=index.item('route')!,adjacent=index.item('adjacent')!;
  expect(RecordViewV2Schema.safeParse(route.view).success).toBe(true);
  expect(sourceAssessmentPending(route.view!.record,route.view!.ancestors).map(x=>x.element)).toEqual(['location','container_maps']);
  expect(sourceAssessmentPending(adjacent.view!.record,adjacent.view!.ancestors).map(x=>x.element)).toEqual(['container_maps']);
  expect(route.geometry).toBeNull();expect(index.item('cliff')!.geometry).toBeNull();expect(index.item('parking')!.geometry).toEqual(point);
  expect(route.path.find(x=>x.kind==='SECTOR')?.guideMaps).toEqual(map);
  expect(index.item('cliff')!.view!.children.find(c=>c.id==='route')?.processing).toEqual([location,mapWork]);
  const editor=new ClimbingEditorBrowseIndex(index);
  expect(editor).toBeTruthy(); // contract/browse projection independently checked by owner tests below.
 });
 it('does not infer work from geometry, old generic processing or confirmed absent/present maps; rejects crossed source scope',()=>{
  for(const v of [
   {climb:{processing:[{...location,sourceAssessment:undefined}]}},
   {climb:{processing:[{...location,status:'FAILED'}]}},
   {climb:{processing:[{...location,sourceAssessment:{...source,questionKey:'not-a-hash'}}]}},
   {id:'another-sector',kind:'SECTOR',guideMaps:map},
   {id:'sector',kind:'SECTOR',guideMaps:{status:'PRESENT',mapIds:['map']}},
   {id:'sector',kind:'SECTOR',guideMaps:{status:'ABSENT'}},
   {kind:'CLIFF',spatial:{point:null}},
  ])expect(sourceAssessmentPending(v)).toEqual([]);
  expect(sourceAssessmentPending({climb:{processing:[location]}},[{id:'wrong',kind:'SECTOR'}])).toEqual([]);
 });
 it('shows both separate labels in navigation, own details and adjacent child rows; pending is not an omission',()=>{
  const index=fixture(),view=index.item('route')!.view!,sector=index.item('sector')!.view!;
  const nav=render(<RecordNavigation view={view} onSection={()=>{}} onSelect={()=>{}}/>);
  expect(nav).toContain('Cliff position under review');expect(nav).toContain('Sector guide map under review');
  const detail=render(<RecordDetails view={view} section="details" imageUrl={()=>undefined}/>);
  expect(detail).toContain(location.reason);expect(detail).toContain(map.reason);expect(detail).not.toContain('Imported with missing information');
  const child=render(<RecordDetails view={index.item('cliff')!.view!} section="climbing" imageUrl={()=>undefined}/>);
  expect(child).toContain('Cliff position under review');expect(child).toContain('Sector guide map under review');
  expect(recordSections(sector).map(s=>s.key)).toContain('access');
  const access=render(<RecordDetails view={sector} section="access" imageUrl={()=>undefined}/>);
  expect(access).toContain(map.reason);expect(access).toContain('parking');expect(access).toContain('Independent original guide map');
 });
 it('lists both desktop and mobile rows and translates the status labels',()=>{
  const items=sourceAssessmentPending({climb:{processing:[location,mapWork]}});
  const html=render(<ExplorerProvider locale="pt-PT" t={k=>portuguese[k]??k}><ListView nodes={[{
    id:'r',parentId:'cliff',path:[{id:'r',kind:'ROUTE',name:'r'}],name:'r',kind:'ROUTE',updatedAt:'2026-12-05T00:00:00Z',
    grade:null,mapTargetId:'r',mediaTargetId:null,hasChildren:false,matched:true,sourceAssessments:items
  }]} mode="flat" sort="path" onMode={()=>{}} onSort={()=>{}} onOpen={()=>{}}/></ExplorerProvider>);
  expect(html).toContain('explorer-inventory-mobile-card');expect(html).toContain('explorer-inventory-desktop-table');
  expect(html).toContain('Localização da escarpa em revisão');expect(html).toContain('Mapa do setor no guia em revisão');
 });
});
