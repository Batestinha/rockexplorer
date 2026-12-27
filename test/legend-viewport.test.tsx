import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
import type {LayerSpecification,Map as LibreMap} from 'maplibre-gl';
import {MapLegend} from '../src/MapLegend.js';
import {discoveryLegendGroups,explorerLegendContent} from '../src/legend-content.js';
import {legendMetadata,type LegendLayer} from '../src/map/legend-layer.js';
import {observeLegend,resolveLegend,type LegendViewport} from '../src/map/legend-viewport.js';
import {DEFAULT_MAP_ANNOTATIONS} from '../src/map/map-annotations.js';
import {outdoorMapLayers} from '../src/map/outdoor-map-style.js';
import {localRoad,roadClasses} from '../src/map/road-classes.js';
import type {MapCatalog} from '../src/map/vocabulary.js';

const outdoor=outdoorMapLayers({sources:[{sourceId:'a',outdoorContract:'fixture'}]} as unknown as MapCatalog,DEFAULT_MAP_ANNOTATIONS,true,true);
const layer=(id:string,entry:LegendLayer):LayerSpecification=>({id,source:'test',type:'line',metadata:legendMetadata(entry)});
const hit=(id:string,properties:Record<string,unknown>={})=>({layer:{id},properties});
function render(viewport:LegendViewport){
  const content=explorerLegendContent({viewport,groups:discoveryLegendGroups(viewport,true),approaches:false,osmTrails:true,
    rockdevTrails:false,roads:true,roadsToggle:{checked:false,onChange(){}},viaFerratas:true,officialRoutes:true,outdoor:true,pois:true});
  return renderToStaticMarkup(<MapLegend content={content} open onOpenChange={()=>{}}/>);
}

describe('derived legend',()=>{
  it('requires an explicit legend decision for every outdoor layer',()=>{
    const backdrop=new Set(['landcover','water','boundaries','buildings','infrastructure','natural-lines','barriers','gates','pois','poi-symbols']);
    const unclassified=outdoor.filter(layer=>{
      const name=layer.id.split(':').at(-1)!;
      return !layer.metadata&&!backdrop.has(name)&&!/-((halo|surface|cable|labels|text|symbols))$/.test(name);
    });
    expect(unclassified.map(l=>l.id)).toEqual([]);
  });
  it('uses the same classes and reference widths as the rendered outdoor style',()=>{
    const road=outdoor.find(l=>l.id.endsWith(':roads'));
    if(road?.type!=='line')throw Error('missing roads');
    const ink=createExpression(road.paint?.['line-color']),width=createExpression(road.paint?.['line-width']);
    if(ink.result==='error'||width.result==='error')throw Error('invalid road expressions');
    for(const entry of [...roadClasses,localRoad]){
      for(const highway of 'highways' in entry?entry.highways:['residential']){
        const feature={type:'LineString' as const,properties:{highway}};
        expect(ink.value.evaluate({zoom:14},feature)).toBe(entry.color);
        expect(width.value.evaluate({zoom:14},feature)).toBeCloseTo(entry.width);
        const html=render(resolveLegend(outdoor,14,()=>[hit(road.id,{highway})]));
        expect(html).toContain(entry.label);
        expect(html).toContain('stroke="'+entry.color+'" stroke-width="'+entry.width+'"');
      }
    }
  });
  it('keeps only the visible explanations, deduplicating tiles and excluding decorative passes',()=>{
    const html=render(resolveLegend(outdoor,15,ids=>{
      expect(ids).toContain('rockdev-outdoor:a:trails-clear');
      expect(ids.some(id=>/-(halo|surface|labels|cable)$/.test(id))).toBe(false);
      return [hit('rockdev-outdoor:a:roads',{highway:'track',surface:'gravel'}),hit('rockdev-outdoor:a:roads',{highway:'track'}),
        hit('rockdev-outdoor:a:trails-clear',{sac_scale:'hiking',trail_visibility:'good'})];
    }));
    expect(html.match(/>Track</g)).toHaveLength(1);
    for(const text of ['Edge: unpaved','T1 · Hiking','Trail visibility: clear'])expect(html).toContain(text);
    for(const text of ['Motorway','Edge: paved','T2 ·','Via ferrata','Landscape','Official routes'])expect(html).not.toContain(text);
  });
  it('retains the switch when hidden or out of scale, removes unavailable layers and skips empty queries',()=>{
    const query=vi.fn(()=>[]);
    for(const overrides of [{layout:{visibility:'none' as const}},{maxzoom:12},{minzoom:13}]){
      const html=render(resolveLegend([{...layer('r','context-road'),...overrides}],12,query));
      expect(html).toContain('Show Roads');expect(html).not.toContain('Motorway');
    }
    expect(render(resolveLegend([],12,query))).not.toContain('Show Roads');
    expect(query).not.toHaveBeenCalled();
  });
  it('uses rendered group rings, sketch and discovery artwork, including crossed leads',()=>{
    const layers=[layer('a','marker'),layer('b','lead'),layer('c','rough'),layer('d','search')];
    const html=render(resolveLegend(layers,14,()=>[hit('a',{iconId:'rockexplorer-group:CLIFF:2:0:b0s24t0u0'}),
      hit('b',{artwork:'MACHINE_CLIFF',busted:true}),hit('c'),hit('d',{target:'BOULDER'})]));
    expect(html).toContain('data-discipline="SPORT"');expect(html).not.toContain('data-discipline="TRAD"');
    expect(html).toContain('Very rough');expect(html).not.toContain('Sketch outline');
    expect(html).toContain('BOULDER_SEARCH_AREA');expect(html).toContain('data-busted="true"');
    expect(html).toContain('MACHINE_CLIFF');expect(html).not.toContain('MACHINE_BOULDER');
    expect(html).toContain('Advanced');expect(html).toContain('Early');
  });
  it('includes DOM markers and skips malformed raster metadata',()=>{
    const ramp={id:'bad',title:'Bad ramp',legend:[{value:1,color:'invalid'}]};
    const html=render(resolveLegend([{id:'image',type:'raster',source:'image',metadata:legendMetadata({ramp})}],14,()=>[],
      [{legend:'unknown-position',marker:'rx-unknown-group:2:b8s16t0u0'},{legend:'obsolete-access'}]));
    expect(html).toContain('Position unknown');expect(html).toContain('Obsolete parking');
    expect(html).toContain('data-discipline="BOULDERING"');expect(html).not.toContain('Bad ramp');
  });
  it('projects raster units and actual thematic categories without manufacturing an imagery key',()=>{
    const ramp={id:'slope',title:'Slope',units:'°',legend:[{value:40,color:'#cd3255'}]};
    const html=render(resolveLegend([layer('land',{overlay:'l',title:'Cover',key:'land.classification',color:'#abcdef'}),
      {id:'image',type:'raster',source:'image',metadata:legendMetadata({ramp})},
      {id:'plain',type:'raster',source:'image'}],10,ids=>{
        expect(ids).toEqual(['land']);return [hit('land',{category:'5'})];
      }));
    expect(html).toContain('40°');expect(html).toContain('#cd3255');
    expect(html).toContain('Forests');expect(html).not.toContain('Pastures');
  });
  it('coalesces updates, ignores repeated sets, and releases all listeners and pending work',()=>{
    vi.useFakeTimers();
    vi.stubGlobal('MutationObserver',class {observe(){} disconnect(){}});
    try{
      const events=new Map<string,()=>void>(),notify=vi.fn(),query=vi.fn(()=>[hit('r',{highway:'primary'})]);
      const map={getCanvasContainer:()=>({getBoundingClientRect:()=>({}),querySelectorAll:()=>[]}),on:(e:string,f:()=>void)=>events.set(e,f),off:(e:string)=>events.delete(e),isMoving:()=>false,getZoom:()=>14,
        getStyle:()=>({layers:[layer('r','road')]}),queryRenderedFeatures:query} as unknown as LibreMap;
      const dispose=observeLegend(map,notify);
      events.get('idle')!();events.get('moveend')!();vi.advanceTimersByTime(200);
      expect(query).toHaveBeenCalledTimes(1);
      events.get('sourcedata')!();vi.advanceTimersByTime(200);expect(notify).toHaveBeenCalledTimes(1);
      events.get('styledata')!();dispose();vi.runAllTimers();
      expect(events.size).toBe(0);expect(query).toHaveBeenCalledTimes(2);
    }finally{vi.useRealTimers();vi.unstubAllGlobals();}
  });
});
