import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {VERY_ROUGH_METRES} from '../src/climbing/very-rough.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {installPlaceLayers} from '../src/map/place-layers.js';
import {VERY_ROUGH_RING_IMAGE,sketchPresentation,veryRoughPresentation} from '../src/map/place-artwork.js';
import {explorerLegendContent,VERY_ROUGH_LABEL,VERY_ROUGH_NOTICE,veryRoughText} from '../src/legend-content.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {VeryRoughSymbol} from '../src/PlaceSymbol.js';
import {portuguese} from '../src/portuguese.js';

const boulder=(id:string,precision:ClimbingRecord['spatial']['precision'],horizontalUncertaintyMetres:number|null):ClimbingRecord=>ClimbingRecordSchema.parse({
  id,revision:1,kind:'BOULDER',parentId:null,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:{type:'Point',coordinates:[-8,39]},footprint:null,precision,horizontalUncertaintyMetres,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});

describe('uncertain positions across place types',()=>{
  it('marks explorer items with the shared rule, beside the sketch flag',()=>{
    const records=[boulder('far','SKETCH',VERY_ROUGH_METRES+1),boulder('edge','SKETCH',VERY_ROUGH_METRES),boulder('near','SKETCH',120),
      boulder('unknown','SKETCH',null),boulder('precise','PRECISE',VERY_ROUGH_METRES*4)];
    const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-10T00:00:00.000Z'})),new Map(),'1');
    const details=(id:string)=>index.item(id)!.details;
    expect(details('far')).toMatchObject({sketch:true,veryRough:true});
    for(const id of ['edge','near','unknown'])expect(details(id)).toMatchObject({sketch:true,veryRough:false});
    expect(details('precise')).toMatchObject({sketch:false,veryRough:true});
  });
  it('carries the flag onto map features independent of sketch provenance',()=>{
    const place=(placeId:string,sketch:boolean,veryRough:boolean)=>({placeId,parentPlaceId:null,kind:'BOULDER' as const,name:placeId,lifecycle:'DEVELOPMENT_ADVANCED',
      location:{type:'Point' as const,coordinates:[-8+Number(placeId.length)*0.01,39] as [number,number]},sketch,veryRough});
    const features=hierarchyFeatures([place('a',true,true),place('bb',true,false),place('ccc',false,true)] as never,undefined,19,
      ()=>({priority:1,color:'#000',iconId:'x'})).features.map(feature=>feature.properties!);
    expect(Object.fromEntries(features.map(p=>[p.id,[p.sketch,p.veryRough]]))).toEqual({a:[true,true],bb:[true,false],ccc:[false,true]});
  });
  it('fades the marker and draws a dashed ring icon beyond the grey sketch ring',()=>{
    const layers:Array<Record<string,unknown>>=[],handlers=new Map<string,(event:{id:string})=>void>();
    const map={getLayer:()=>undefined,getSource:()=>undefined,addSource:vi.fn(),addLayer:(layer:Record<string,unknown>)=>layers.push(layer),
      on:(name:string,handler:(event:{id:string})=>void)=>handlers.set(name,handler),off:vi.fn(),hasImage:()=>false,addImage:vi.fn(),getStyle:()=>({})};
    vi.stubGlobal('window',{devicePixelRatio:1});
    try {
      installPlaceLayers(map as never,{type:'FeatureCollection',features:[]});
    } finally {
      vi.unstubAllGlobals();
    }
    const ids=layers.map(layer=>layer.id);
    expect(ids.indexOf('rockdev-place-very-rough-ring')).toBeGreaterThan(ids.indexOf('rockdev-place-sketch-ring'));
    const ring=layers.find(layer=>layer.id==='rockdev-place-very-rough-ring')!;
    expect(ring).toMatchObject({type:'symbol',filter:['all',['==',['get','nodeKind'],'PLACE'],['==',['get','veryRough'],true]],
      layout:{'icon-image':VERY_ROUGH_RING_IMAGE}});
    const icons=layers.find(layer=>layer.id==='rockdev-places')! as {paint:{'icon-opacity':unknown[]}};
    expect(JSON.stringify(icons.paint['icon-opacity'])).toContain(`"veryRough"],false],["case",["boolean",["get","dimmed"],false],${veryRoughPresentation.markerOpacity*0.6},${veryRoughPresentation.markerOpacity}]`);
    // The ring image is registered with the place images and drawn on demand.
    expect(handlers.has('styleimagemissing')).toBe(true);
    // The face remains faded relative to a sketch, with contrasting dashes on light and dark tiles.
    expect(veryRoughPresentation.markerOpacity).toBeGreaterThanOrEqual(0.6);
    expect(veryRoughPresentation.markerOpacity).toBeLessThan(0.7);
    expect(veryRoughPresentation.halo).not.toBe(veryRoughPresentation.ring);
    expect(veryRoughPresentation.ringScale).toBeGreaterThan(sketchPresentation.ringScale);
    expect(veryRoughPresentation.ringScale).toBeLessThan(1);
  });
  it('has a legend row and panel text that name the shared threshold, in English and Portuguese',()=>{
    const content=explorerLegendContent({approaches:false,osmTrails:false,rockdevTrails:false,roads:false,viaFerratas:false,officialRoutes:false,outdoor:false,pois:false,rasters:[]} as never);
    const badges=content.groups?.find(group=>group.key==='lifecycle')?.body;
    const english=renderToStaticMarkup(<>{badges}</>);
    expect(english).toContain('data-sketch="very-rough"');
    expect(english).toContain(`&gt;${VERY_ROUGH_METRES} m uncertainty`);
    const pt=(key:string)=>portuguese[key]??key;
    expect(portuguese[VERY_ROUGH_LABEL]).toBeTruthy();expect(portuguese[VERY_ROUGH_NOTICE]).toBeTruthy();
    expect(veryRoughText(VERY_ROUGH_NOTICE,pt)).toContain(`mais de ${VERY_ROUGH_METRES} m`);
    expect(veryRoughText(VERY_ROUGH_NOTICE,key=>key)).not.toContain('{metres}');
    const translated=renderToStaticMarkup(<ExplorerProvider t={pt} locale="pt-PT">{badges}</ExplorerProvider>);
    expect(translated).toContain(`Muito aproximado · &gt;${VERY_ROUGH_METRES} m de incerteza`);
    const symbol=renderToStaticMarkup(<VeryRoughSymbol/>);
    // The marker's own artwork, then its two rings: the grey sketch ring and the dashed one beyond it.
    const rings=[...symbol.matchAll(/<circle[^>]*fill="none"[^>]*>/gu)].map(match=>match[0]).slice(-2);
    expect(rings[0]).toContain(`r="${40*sketchPresentation.ringScale}"`);expect(rings[0]).not.toContain('stroke-dasharray');
    expect(rings[1]).toContain(`r="${40*veryRoughPresentation.ringScale}"`);expect(rings[1]).toContain('stroke-dasharray');
    expect(symbol).toContain(`opacity="${veryRoughPresentation.markerOpacity}"`);
  });
});
