import {visibilityGroup} from '../src/legend-visibility.js';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,it,expect,vi} from 'vitest';
import {SectorAccessLegend,LegendToggleRow,MapLegend,type ExplorerLegendContent} from '../src/MapLegend.js';
import {MapLayers} from '../src/MapLayers.js';
import {discoveryLegendGroups,leadLegendGroup,explorerLegendContent,SKETCH_OUTLINE_LABEL,SKETCH_RING_LABEL} from '../src/legend-content.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {geographicMarkers,indexMarkers,markerRegistry,mapMarkerKinds,markers} from '../src/map/presentation-registry.js';
import {leadKeys} from '../src/map/lead-artwork.js';
import {parkingPinPresentation} from '../src/map/place-artwork.js';
const content:ExplorerLegendContent={approaches:false,osmTrails:false,rockdevTrails:false,roads:true,viaFerratas:false,officialRoutes:false,outdoor:true,pois:true,rasters:[]};
const initial=(change:Partial<ExplorerLegendContent>={})=>renderToStaticMarkup(<MapLegend open onOpenChange={()=>{}} content={{...content,...change}}/>);
function withSections(closed:Record<string,boolean>,render:()=>string){
  vi.stubGlobal('localStorage',{getItem:()=>JSON.stringify(closed)});
  try{return render();}finally{vi.unstubAllGlobals();}
}
const legend=(change:Partial<ExplorerLegendContent>={})=>withSections({
  lifecycle:false,access:false,leads:false,search:false,roads:false,paths:false,opportunities:false,
},()=>initial(change));
describe('map legend',()=>{
 it('indexes additions and removals from the definitions alone',()=>{
  const base={ROCK:{role:'PLACE',label:'Rock'},OLD:{role:'PLACE',label:'Alias',legend:false}} as const;
  const before=indexMarkers(base);
  const added=indexMarkers({...base,NEW:{role:'PLACE',label:'New rock'},LENS:{role:'SEARCH',label:'New lens'}});
  expect(before.keys).toEqual(['ROCK','OLD']);
  expect(before.places).toEqual(['ROCK']);
  expect(added.keys).toEqual(['ROCK','OLD','NEW','LENS']);
  expect(added.places).toEqual(['ROCK','NEW']);
  expect(added.search).toEqual(['LENS']);
  const removed=indexMarkers({OLD:base.OLD});
  expect(removed.keys).not.toContain('ROCK');
  expect(removed.places).toEqual([]);
 });
 it('renders exactly one row per public marker, using its registered label and artwork',()=>{
  const html=legend(explorerLegendContent({...content,places:{sketch:false},groups:discoveryLegendGroups()}));
  expect(mapMarkerKinds).toEqual(Object.keys(markerRegistry));
  expect(markers.leads).toEqual(leadKeys);
  const examples=[...html.matchAll(/data-legend-geography="(\d+)">(.*?)<\/div>/g)];
  expect(examples.map(m=>Number(m[1]))).toEqual(geographicMarkers.map(m=>m.level));
  for(const [i,m] of examples.entries()){
    expect(m[2]).toContain('class="geo-symbol"');
    expect(m[2]).toContain(geographicMarkers[i]!.example);
  }
  const registered=html.replace(/data-legend-geography="\d+">.*?<\/div>/g,'');
  const ids=[...registered.matchAll(/data-(?:artwork|container)="([^"]+)"/g)].map(match=>match[1]);
  const listed=mapMarkerKinds.filter(key=>!('legend' in markerRegistry[key] && markerRegistry[key].legend===false));
  expect(ids.sort()).toEqual([...listed].sort());
  for(const key of listed)expect(html).toContain('>'+markerRegistry[key].label+'<');
 });
 it('explains uniform and mixed leads independently of disciplines',()=>{
  const group=leadLegendGroup();
  const body=renderToStaticMarkup(<>{group.body}</>);
  expect(body.match(/data-role="OPPORTUNITY"/g)).toHaveLength(leadKeys.length);
  expect(body).toContain('Lead or mixed group');
  expect(group.help).toContain('different kinds');
  expect(body).not.toContain('data-discipline-icon');
 });
 it('opens only Places on first use and keeps every other group reachable',()=>{
  const html=initial(explorerLegendContent({...content,osmTrails:true,groups:discoveryLegendGroups()}));
  expect([...html.matchAll(/data-legend-section="([^"]+)"/g)].map(m=>m[1])).toEqual([
    'places','lifecycle','leads','search','access','paths','roads','landscape','obsolete',
  ]);
  expect(html.match(/data-ui="collapse-panel"/g)).toHaveLength(1);
  expect([...html.matchAll(/data-legend-kind="([^"]+)"/g)].map(m=>m[1])).toEqual(markers.places);
  for(const detail of ['data-sketch=', 'data-legend-rings=', 'data-artwork="PARKING"', 'Motorway','data-role="OPPORTUNITY"'])expect(html).not.toContain(detail);
 });
 it('respects explicit choices for both open and closed groups and leaves layer switches available',()=>{
  const html=withSections({places:true,roads:false},()=>initial(explorerLegendContent({...content,trailsToggle:{checked:true,onChange(){}}})));
  expect(html).not.toContain('data-legend-kind=');
  expect(html).toContain('Motorway');
  expect(html).toContain('Show Trails &amp; paths');
  expect(html).not.toContain('Unrated path');
 });
 it('keeps badge and ring details separate from the registered place rows',()=>{
  const html=legend(explorerLegendContent({...content,places:{sketch:false,kinds:['CLIFF','BOULDER','CLIMBING_FACILITY']}}));
  const [places,mix]=html.slice(html.indexOf('data-legend-kind=')).split('data-legend-rings="true"');
  expect(places).not.toContain('data-discipline-icon');
  for(const kind of ['CLIFF','BOULDER','CLIMBING_FACILITY'])expect(places?.split('data-artwork="'+kind+'"')).toHaveLength(2);
  for(const discipline of ['BOULDERING','SPORT','TRAD'])expect(mix).toContain('data-discipline-icon="'+discipline+'"');
  expect(mix).not.toContain('data-artwork');
  expect(html).not.toContain('data-legend-section="access"');
 });
 it('groups access symbols independently of trail visibility and omits unavailable sections',()=>{
  const html=legend(explorerLegendContent({...content,approaches:true}));
  for(const label of ['Parking &amp; approaches','Parking','Approach path · Rockdev','Preferred approach','Parking connection','Help: Parking connection'])expect(html).toContain(label);
  expect(html).not.toContain('Trails &amp; paths');
  expect(html.match(/Approach path · Rockdev/g)).toHaveLength(1);
  expect(initial(explorerLegendContent({...content,places:{parking:false,approaches:false}}))).not.toContain('data-legend-section="access"');
 });
 it('explains roads and no longer has a points of interest section',()=>{
  const html=legend();
  for(const label of ['Roads','Motorway','Main road','Secondary road','Local road or street','Edge: unpaved'])expect(html).toContain(label);
  expect(html).not.toContain('Points of interest');
 });
 it('shows surface edges only on the outdoor map, and no road key when roads are off',()=>{
  expect(legend({outdoor:false})).not.toContain('Edge: paved');
  expect(legend({roads:false})).not.toContain('Motorway');
 });
 it('offers grade help without rendering its explanation, with collapsing sections and persistent toggles',()=>{
  const html=legend({roads:false,osmTrails:false,trailsToggle:{checked:false,onChange(){}},roadsToggle:{checked:false,onChange(){}}});
  for(const label of ['Trails &amp; paths','Help: T1','Motorway','Show Roads'])expect(html).toContain(label);
  expect(html).not.toContain('Well-trodden path, flat or gently sloped');expect(html).not.toContain('What each grade means');expect(html).not.toContain('Difficulty (SAC');
  expect(html.match(/data-off="true"/g)?.length).toBe(2);expect(html).toContain('data-ui="collapse-header"');expect(html).toContain('class="min-w-0 map-key-section"');
 });
 it('gives an entry its own named toggle',()=>{
  const html=renderToStaticMarkup(<LegendToggleRow symbol={<i/>} label="Rock cluster" title="Rock cluster · LiDAR" checked onChange={()=>{}}/>);
  expect(html).toContain('aria-label="Show Rock cluster · LiDAR"');expect(html).toContain('aria-checked="true"');
 });
 it('builds the same places, lifecycle and path sections for every application, with its groups in between',()=>{
  const html=legend(explorerLegendContent({...content,approaches:true,osmTrails:true,
    places:{kinds:['BOULDER','SECTOR','AREA','REGION'],containerColors:{SECTOR:'#F4511E'},parking:{checked:true,onChange(){}},approaches:true,footer:<p>app note</p>},
    groups:[{key:'opportunities',title:'Opportunities',body:<i/>}]}));
  const order=['data-legend-section="places"','data-legend-kind="BOULDER"','data-legend-kind="SECTOR"',
    'data-legend-section="lifecycle"','>Early<',SKETCH_RING_LABEL,'app note',
    'data-legend-section="opportunities"','data-legend-section="access"','Approach path · Rockdev','data-legend-section="paths"'];
  const positions=order.map(label=>html.indexOf(label));
  expect(positions.every(index=>index>=0)).toBe(true);
  expect(positions).toEqual([...positions].sort((a,b)=>a-b));
  expect(html).toContain('data-container-boundary="SECTOR"');expect(html).toContain('data-sketch="ring"');
  // A group's border is a tint, never an outline, so the key shows a tint chip and no dashed "estimated boundary".
  expect(html).toMatch(/data-container-boundary="SECTOR" data-wash="true"/);expect(html).not.toContain('data-sketch="outline"');expect(html).not.toContain(SKETCH_OUTLINE_LABEL);
  expect(html).toContain('aria-label="Show Parking"');expect(html.match(/aria-label="Show Approach path/g)).toBeNull();
 });
 it('draws the legend parking row with the same pin artwork the map marker uses',()=>{
  const html=renderToStaticMarkup(<SectorAccessLegend/>);
  expect(html).toContain('data-artwork="PARKING"');expect(html).toContain(parkingPinPresentation.url.slice(0,40));
  expect(html).not.toContain('legend-parking-symbol');expect(parkingPinPresentation.svg).toContain('<svg');
 });
 it('leaves the sketch tier out when a map never shows it, and translates it otherwise',()=>{
  const plain=legend(explorerLegendContent({...content,places:{sketch:false},lifecycle:false}));
  expect(plain).not.toContain('data-sketch=');expect(plain).not.toContain('Development stages');
  const pt=withSections({lifecycle:false,access:false},()=>renderToStaticMarkup(<ExplorerProvider t={key=>key} locale="pt-PT"><MapLegend open onOpenChange={()=>{}} content={explorerLegendContent(content)}/></ExplorerProvider>));
  expect(pt).toContain('Distintivos e anéis dos marcadores');expect(pt).toContain('Estacionamento e acessos');
  expect(pt).toContain('Posição estimada');expect(pt).not.toContain('Contorno estimado');expect(pt).toContain('Estacionamento');
 });
 it('builds nothing while closed',()=>{
  expect(renderToStaticMarkup(<MapLegend open={false} onOpenChange={()=>{}} content={content}/>)).not.toContain('Motorway');
 });
 it('renders only the credits of closed layers',()=>{
  let built=0;const Control=()=>{built++;return <input/>;};
  const controls={open:false,onOpenChange(){},view:null,rasters:<Control/>,datasets:<Control/>,credits:<i>credit</i>} as never;
  const closed=renderToStaticMarkup(<MapLayers controls={controls}/>);
  expect(built).toBe(0);expect(closed).toContain('credit');expect(closed).not.toContain('<input');
  const open=renderToStaticMarkup(<MapLayers controls={{...(controls as object),open:true} as never}/>);
  expect(open).toContain('credit');expect(open).toContain('Overlays');
  expect(built).toBe(0); // Closed accordion panels mount lazily.
  vi.stubGlobal('sessionStorage',{getItem:()=>JSON.stringify({environment:true})});
  try{
    const expanded=renderToStaticMarkup(<MapLayers controls={{...(controls as object),open:true} as never}/>);
    expect(built).toBe(2);expect(expanded).toContain('credit');
  }finally{vi.unstubAllGlobals();}
 });
});

describe('visibility controls',()=>{
 it('changes the group atomically and restores only surviving choices',()=>{
  let saved:string|null=null;
  vi.stubGlobal('localStorage',{setItem:(_:string,s:string)=>{saved=s;},getItem:()=>saved});
  try{
   const apply=vi.fn();
   const group=visibilityGroup('example',['a','b','c'],key=>key!=='b',apply);
   group.toggle.onChange(false);
   expect(apply.mock.calls).toEqual([[[]]]);
   const updated=visibilityGroup('example',['a','b','d'],()=>false,apply);
   updated.toggle.onChange(true);
   expect(apply).toHaveBeenLastCalledWith(['a']);
   group.row('a').onChange(false);
   expect(apply).toHaveBeenLastCalledWith(['c']);
  }finally{vi.unstubAllGlobals();}
 });
 it('keeps disabled discovery switches available and terrain variants under one control',()=>{
  const write=vi.fn();
  const settings={boulderLeads:false,cliffLeads:false,searchTerrain:false,bustedLeads:false,
    searchAreas:false,searched:false,bustedSearchAreas:false};
  const groups=discoveryLegendGroups({settings,write});
  const html=legend({groups});
  for(const name of ['Boulder leads','Cliff leads','Search terrain','Show busted leads','Open search areas','Show busted search areas','Searched ground'])
    expect(html.split('aria-label="'+name+'"')).toHaveLength(2);
  for(const key of [...markers.leads,...markers.search])expect(html).toContain('data-artwork="'+key+'"');
  expect(html).not.toContain('Show Lead or mixed group');
  groups[0]!.toggle!.onChange(true);
  expect(write).toHaveBeenLastCalledWith({boulderLeads:true,cliffLeads:true,searchTerrain:true,bustedLeads:false});
  groups[1]!.toggle!.onChange(true);
  expect(write).toHaveBeenLastCalledWith({searchAreas:true,searched:false,bustedSearchAreas:false});
 });
});
