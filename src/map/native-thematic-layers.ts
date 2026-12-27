import {legendMetadata} from './legend-layer.js';
import type {ExpressionSpecification,Map as MapLibreMap} from 'maplibre-gl';
import {ROCK_TYPE_LEAVES} from './rock-types.js';
import {landOverlayDefinition} from './land-overlays.js';
import {thematicStack,type ThematicLayer as OverlayLayerV2,type ThematicLayerState as OverlayLayerState,type ThematicLayerStatus} from './thematic-types.js';
import {MIXED_ROCK_COLOR,rockPatternPixels} from './rock-type-pattern.js';

export type NativeThematicLayer={layer:OverlayLayerV2;state:OverlayLayerState;categories:readonly string[];rockTypes:readonly string[]};
export type NativeThematicReport={statuses:Record<string,ThematicLayerStatus>;categories:Record<string,string[]>;filteredEmpty:Record<string,boolean>};
const prefix='rockdev-native-thematic:',patternPrefix='rockdev-native-rock-stripes:';
const hatchPrefix='rockdev-native-hatch:';
// Parcels are outlines only, and too many to show before this zoom.
const OUTLINE_KEY='land.cadastre',OUTLINE_MINIMUM_ZOOM=13;
const suffixes=['-fill','-mixed','-line','-points'] as const;
/** Stripes let what lies beneath show between them; each overlay leans its own way so two of them cross instead of merging. */
export function hatchPixels(color:string,direction:number){
  const size=24,width=7,data=new Uint8ClampedArray(size*size*4),rgb=[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const at=(y*size+x)*4,step=direction?x+y:x-y+size;
    data[at]=rgb[0]!;data[at+1]=rgb[1]!;data[at+2]=rgb[2]!;data[at+3]=step%size<width?255:0;
  }
  return {width:size,height:size,data};
}
/** One rule whatever else is on: designation overlays are always striped with a border; land classification and rock types stay solid, because their colours are the information. */
export const overlayIsHatched=(key:string)=>key.startsWith('icnf.')||key==='land.ownership';
// Stripes cover less of the map than a fill, so the same slider value needs more strength to read as clearly.
const hatchOpacity=(opacity:number)=>Math.min(1,opacity*3.5);
// A solid overlay sharing the map keeps enough strength to read through what lies around it.
const OVERLAPPED_SOLID_OPACITY=.6;
const sourceBase=(item:NativeThematicLayer,retry:number)=>`${prefix}${item.layer.id}:${item.layer.displayReleaseId}:${retry}`;
// Tiles that change (ICNF's chosen datasets) get their own source, so the old one can stay until the new one is ready.
const sourceId=(item:NativeThematicLayer,retry:number)=>{const query=item.layer.tiles?.split('?')[1];return sourceBase(item,retry)+(query?':'+query:'');};

export function nativeThematicMatches(item:NativeThematicLayer,properties:Record<string,unknown>){
  if(item.layer.key==='geology.rock-types')return String(properties.rockTypeIds??'').split(',').some(id=>item.rockTypes.includes(id));
  return !landOverlayDefinition(item.layer.key)||item.categories.includes(String(properties.category??'UNKNOWN'));
}
export function nativeThematicFilter(item:NativeThematicLayer):ExpressionSpecification{
  if(item.layer.key==='geology.rock-types')return item.rockTypes.length?['any',...item.rockTypes.map(id=>
    ['in',','+id+',',['concat',',',['coalesce',['get','rockTypeIds'],''],',']] as ExpressionSpecification)]:['literal',false];
  return landOverlayDefinition(item.layer.key)?['in',['coalesce',['get','category'],'UNKNOWN'],['literal',[...item.categories]]]:['literal',true];
}
function categoryColors(property:string,entries:readonly (readonly [string,string])[],fallback:string):ExpressionSpecification|string{
  const first=entries[0];if(!first)return fallback;
  return ['match',['get',property],first[0],first[1],...entries.slice(1).flat(),fallback];
}
export function nativeThematicColor(item:NativeThematicLayer):ExpressionSpecification|string{
  if(item.layer.key==='geology.rock-types')return categoryColors('rockTypeIds',ROCK_TYPE_LEAVES.map(t=>[t.id,t.color??'#969b99']),MIXED_ROCK_COLOR);
  const land=landOverlayDefinition(item.layer.key);
  return land?categoryColors('category',Object.entries(land.colors),land.colors.UNKNOWN):item.layer.color;
}

/** MapLibre owns tile cancellation, worker decoding, GPU buffers and reuse.
 * React only updates visibility/style; camera movement never rebuilds GeoJSON. */
export class NativeThematicLayers {
  private layers:readonly NativeThematicLayer[]=[];
  private retry=0;
  private owned=new Map<string,string>();
  private images=new Set<string>();
  private failed=new Set<string>();
  private hatched=new Map<string,boolean>();
  private strokedSolid=new Set<string>();
  private outlineOnly=new Set<string>();
  private replaces=new Map<string,string>();
  private replacing=new Set<string>();
  private timer:ReturnType<typeof setTimeout>|undefined;
  private lastReport='';
  private notify:(report:NativeThematicReport)=>void=()=>{};
  constructor(private readonly map:MapLibreMap,private readonly origin=window.location.origin,private readonly tileUrl:(layer:OverlayLayerV2)=>string=layer=>'/api'+layer.tiles+(layer.tiles?.includes('?')?'&':'?')+'budget=500000'){
    map.on('styleimagemissing',this.imageMissing);
    map.on('sourcedata',this.sourceChanged);
    map.on('sourcedataloading',this.sourceLoading);
    map.on('error',this.sourceError);
    map.on('moveend',this.scheduleReport);
    map.on('idle',this.scheduleReport);
  }
  private imageMissing=(event:{id:string})=>{
    if(event.id.startsWith(hatchPrefix)&&!this.map.hasImage(event.id)){
      const [direction,color]=event.id.slice(hatchPrefix.length).split(':');
      if(/^#[0-9a-f]{6}$/iu.test(color??'')){this.map.addImage(event.id,hatchPixels(color!,Number(direction)));this.images.add(event.id);}
      return;
    }
    if(!event.id.startsWith(patternPrefix)||this.map.hasImage(event.id))return;
    const ids=event.id.slice(patternPrefix.length).split(',');
    if(!ids.length||ids.some(id=>!ROCK_TYPE_LEAVES.some(t=>t.id===id)))return;
    this.map.addImage(event.id,rockPatternPixels(ids));this.images.add(event.id);
  };
  private sourceChanged=(event:{sourceId?:string})=>{if(event.sourceId?.startsWith(prefix))this.scheduleReport();};
  private sourceLoading=(event:{sourceId?:string})=>{
    if(event.sourceId?.startsWith(prefix)){this.failed.delete(event.sourceId);this.scheduleReport();}
  };
  private sourceError=(event:{sourceId?:string})=>{
    if(event.sourceId?.startsWith(prefix)){this.failed.add(event.sourceId);this.scheduleReport();}
  };
  private scheduleReport=()=>{
    // Several tiles can finish in one frame. Read properties once, never their
    // lazy GeoJSON geometry, to keep category legends and filter feedback live.
    if(this.timer===undefined)this.timer=setTimeout(()=>{this.timer=undefined;this.report();},150);
  };
  private report(){
    this.settleReplacements();
    const report:NativeThematicReport={statuses:{},categories:{},filteredEmpty:{}};
    for(const item of this.layers){
      const id=sourceId(item,this.retry);if(!this.map.getSource(id))continue;
      const features=this.map.querySourceFeatures(id,{sourceLayer:'objects'});
      report.categories[item.layer.id]=[...new Set(features.map(f=>String(f.properties.category??'UNKNOWN')))].sort();
      report.filteredEmpty[item.layer.id]=features.length>0&&!features.some(f=>nativeThematicMatches(item,f.properties));
      report.statuses[item.layer.id]=item.layer.key===OUTLINE_KEY&&this.map.getZoom()<OUTLINE_MINIMUM_ZOOM?'ZOOM_IN':this.failed.has(id)?'ERROR':!this.map.isSourceLoaded(id)?'LOADING':features.length?'READY':'EMPTY';
    }
    const key=JSON.stringify(report);if(key!==this.lastReport){this.lastReport=key;this.notify(report);}
  }
  update(layers:readonly NativeThematicLayer[],retry:number,notify:(report:NativeThematicReport)=>void,underlay=false){
    this.layers=layers;this.retry=retry;this.notify=notify;
    const desired=new Set(layers.map(item=>sourceId(item,retry)));
    let changed=false;
    // An overlay whose tiles changed keeps drawing until its replacement has loaded, so it never flashes.
    for(const id of [...this.owned.keys()]){
      if(desired.has(id))continue;
      const next=layers.find(item=>id===sourceBase(item,retry)||id.startsWith(sourceBase(item,retry)+':'));
      if(!next){this.remove(id);continue;}
      const target=sourceId(next,retry),pending=this.replaces.get(id);
      if(pending){ // Overtaken before it loaded: drop it, and keep what is on screen until the newest is ready.
        this.remove(id);if(pending!==target){this.replaces.set(target,pending);this.replacing.add(pending);}else this.replacing.delete(pending);
      }else if(!this.replacing.has(id)){this.replaces.set(target,id);this.replacing.add(id);}
    }
    const before=this.map.getStyle().layers.find(l=>l.id.startsWith('rockdev-thematic')||!l.id.startsWith(prefix)&&!l.id.startsWith('rockdev-raster-')&&
      (l.id.startsWith('rockdev-outdoor:')&&l.type==='line'||l.id.startsWith('rockdev-overlay:')||l.id.startsWith('rockdev-selected-footprint')||l.id.startsWith('rockdev-place')||l.id.startsWith('rockdev-detector')||l.id.includes('annotation')||l.type==='symbol'))?.id;
    for(const item of [...layers].sort((a,b)=>thematicStack(a.layer.key)-thematicStack(b.layer.key))){
      const id=sourceId(item,retry),hatch=overlayIsHatched(item.layer.key),signature=JSON.stringify(item)+hatch+(underlay||layers.length>1);
      if(this.owned.get(id)===signature&&this.map.getSource(id))continue;
      changed=true;
      if(!this.map.getSource(id)){
        // Same-origin API cookies retain the ordinary rockdev.view gate. A
        // display release is immutable, and the API rechecks publication access.
        this.map.addSource(id,{type:'vector',tiles:[this.origin+this.tileUrl(item.layer)],minzoom:item.layer.key===OUTLINE_KEY?OUTLINE_MINIMUM_ZOOM:0,maxzoom:18});
      }
      const metadata=legendMetadata({overlay:item.layer.id,key:item.layer.key,title:item.layer.title,color:item.layer.color});
      const selected=nativeThematicFilter(item),color=nativeThematicColor(item);
      const fill:ExpressionSpecification=['all',selected,['==',['geometry-type'],'Polygon'],['!=',['get','mixed'],true]];
      const mixed:ExpressionSpecification=['all',selected,['==',['geometry-type'],'Polygon'],['==',['get','mixed'],true]];
      const line:ExpressionSpecification=['all',selected,['==',['geometry-type'],'LineString']];
      const points:ExpressionSpecification=['all',selected,['==',['geometry-type'],'Point']];
      if(!this.map.getLayer(id+'-fill')){
        // Fill parts share quantized edges. Stroking/antialiasing each subdivided
        // polygon would expose processing cells and tile clipping rectangles.
        this.map.addLayer({id:id+'-fill',type:'fill',source:id,metadata,'source-layer':'objects',filter:fill,
          paint:{'fill-color':color,'fill-opacity':item.state.opacity,'fill-antialias':false}},before);
        this.map.addLayer({id:id+'-mixed',type:'fill',source:id,metadata,'source-layer':'objects',filter:mixed,
          paint:{'fill-pattern':['concat',patternPrefix,['get','rockTypeIds']],'fill-opacity':item.state.opacity,'fill-antialias':false}},before);
        this.map.addLayer({id:id+'-line',type:'line',source:id,metadata,'source-layer':'objects',filter:line,
          paint:{'line-color':color,'line-width':1.5,'line-opacity':.85}},before);
        this.map.addLayer({id:id+'-points',type:'circle',source:id,metadata,'source-layer':'objects',filter:points,
          paint:{'circle-color':color,'circle-radius':5,'circle-stroke-color':'#ffffff','circle-stroke-width':1}},before);
      }else{
        for(const [suffix,filter] of [['-fill',fill],['-mixed',mixed],['-line',line],['-points',points]] as const)this.map.setFilter(id+suffix,filter);
      }
      const pattern:ExpressionSpecification=['concat',hatchPrefix,String(thematicStack(item.layer.key)%2)+':',color as ExpressionSpecification];
      this.map.setPaintProperty(id+'-fill','fill-pattern',hatch?pattern:undefined);
      const solidOverlapped=!hatch&&(underlay||layers.length>1)&&item.layer.key==='land.classification';
      if(solidOverlapped)this.strokedSolid.add(id);else this.strokedSolid.delete(id);
      this.map.setPaintProperty(id+'-line','line-width',hatch||solidOverlapped?2:1.5);
      this.hatched.set(id,hatch);
      if(item.layer.key===OUTLINE_KEY)this.outlineOnly.add(id);
      this.reveal(id,item.state.opacity,!this.replaces.has(id));
      this.owned.set(id,signature);
    }
    // Reestablish category order when enabling a lower layer after an upper one.
    if(changed)for(const item of [...layers].sort((a,b)=>thematicStack(a.layer.key)-thematicStack(b.layer.key)))
      for(const suffix of suffixes)this.map.moveLayer(sourceId(item,retry)+suffix,before);
    this.scheduleReport();
  }
  private reveal(id:string,opacity:number,visible:boolean){
    for(const [suffix,property,value] of [['-fill','fill-opacity',this.hatched.get(id)?hatchOpacity(opacity):this.strokedSolid.has(id)?Math.max(opacity,OVERLAPPED_SOLID_OPACITY):opacity],['-mixed','fill-opacity',opacity],['-line','line-opacity',this.outlineOnly.has(id)?Math.min(1,opacity*2.2):this.hatched.get(id)||this.strokedSolid.has(id)?1:.85],['-points','circle-opacity',1],['-points','circle-stroke-opacity',1]] as const){
      if(!this.map.getLayer(id+suffix))continue;
      this.map.setPaintProperty(id+suffix,property,visible?value:0,{validate:false});
      if(!visible)this.map.setPaintProperty(id+suffix,`${property}-transition`,{duration:0},{validate:false});
    }
  }
  /** Swap in one step once the new tiles are ready, or if they fail, so an error cannot pin the old overlay. */
  private settleReplacements(){
    for(const [next,old] of [...this.replaces]){
      if(!this.map.getSource(next)||!this.map.isSourceLoaded(next)&&!this.failed.has(next))continue;
      const item=this.layers.find(layer=>sourceId(layer,this.retry)===next);
      this.replaces.delete(next);this.replacing.delete(old);if(item)this.reveal(next,item.state.opacity,true);
      this.remove(old);
    }
  }
  private remove(id:string){
    for(const suffix of suffixes)if(this.map.getLayer(id+suffix))this.map.removeLayer(id+suffix);
    if(this.map.getSource(id))this.map.removeSource(id);this.owned.delete(id);this.failed.delete(id);
    for(const [next,old] of [...this.replaces])if(next===id||old===id){this.replaces.delete(next);this.replacing.delete(old);}
  }
  dispose(){
    clearTimeout(this.timer);this.map.off('styleimagemissing',this.imageMissing);this.map.off('sourcedata',this.sourceChanged);
    this.map.off('sourcedataloading',this.sourceLoading);this.map.off('error',this.sourceError);
    this.map.off('moveend',this.scheduleReport);this.map.off('idle',this.scheduleReport);
    if(this.map.getStyle()){
      for(const id of this.owned.keys())this.remove(id);
      for(const id of this.images)if(this.map.hasImage(id))this.map.removeImage(id);
    }
  }
}
