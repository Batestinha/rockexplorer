import {legendMetadata,type LegendLayer} from './legend-layer.js';
import {osmGeographicMaximumZoomExpression,viaFerrataExpression,OUTDOOR_VIA_FERRATA} from './vocabulary.js';
import {MAP_OBJECT_ZOOMS} from './zoom-levels.js';
import {OUTDOOR_DIFFICULTIES,OUTDOOR_WAY_COLORS,OUTDOOR_LAND_COLORS,OUTDOOR_LANDSCAPES,OUTDOOR_VISIBILITY,OUTDOOR_PICTOGRAMS,OUTDOOR_CATEGORY_COLORS,OUTDOOR_PAVED_SURFACES,OUTDOOR_UNPAVED_SURFACES,
  ROCKDEV_POI_CATEGORIES,outdoorPoiCategoryExpression,outdoorWayZoomExpression,type MapCatalog} from './vocabulary.js';
import type {LayerSpecification,Map as MapLibreMap} from 'maplibre-gl';
import type {MapAnnotationPreferences} from './map-annotations.js';
import {MAP_FONT,poiCategoryFilter} from './map-annotations.js';
import {outdoorSources} from './outdoor-sources.js';
import {mapRoadOpacity,mapRoadColor,mapWayWidth,mapTrailWidth,mapTrailDash,mapTrailVisibility,mapSurfaceColor,mapSurfaceDash} from './map-way-paint.js';
import {OUTDOOR_LINE_HALO,OUTDOOR_WATER,OUTDOOR_NEUTRAL} from './vocabulary.js';
import {hasOsmLabels,hasCanonicalGeographicLabels} from './osm-label-capability.js';
import {installDemandImages} from './demand-images.js';
import {MAKI_PATHS,OSM_AMENITY_SYMBOLS,OSM_LABEL_FONT,OSM_LABEL_ITALIC_FONT} from './vocabulary.js';
export {outdoorSources} from './outdoor-sources.js';
export function outdoorMapLayers(catalog:MapCatalog,preferences:MapAnnotationPreferences,trails:boolean,topographic:boolean):LayerSpecification[]{
  const ferratas=preferences.viaFerratasEnabled??trails;
  trails=preferences.trailsEnabled??trails;
  const layers:Record<string,unknown>[]=[];
  for(const source of outdoorSources(catalog)){
    const expanded=hasOsmLabels(source);
    const geographicFallback=!hasCanonicalGeographicLabels(source)&&catalog.sources.some(s=>!('outdoorContract' in s)&&s.kind==='VECTOR_PMTILES'&&s.vectorSchema==='PROTOMAPS');
    const name=`rockdev-map-${source.sourceId}`,prefix=`rockdev-outdoor:${source.sourceId}:`;
    const layer=(id:string,type:string,sourceLayer:string,paint:unknown,layout:unknown={},filter?:unknown,minzoom:number=MAP_OBJECT_ZOOMS.outdoorDetail,legend?:LegendLayer)=>{
      layers.push({id:prefix+id,type,...(legend?{metadata:legendMetadata(legend)}:{}),source:name,'source-layer':sourceLayer,minzoom,paint,layout,...(filter?{filter}:{})});};
    const visible=(enabled:boolean)=>({visibility:enabled?'visible':'none'});
    const polygon=['==',['geometry-type'],'Polygon'],line=['==',['geometry-type'],'LineString'],point=['==',['geometry-type'],'Point'];
    const labels={'text-field':['coalesce',['get','name'],['get','name:pt'],''],'text-font':[MAP_FONT],'text-size':11,'text-max-width':8};
    const labelPaint={'text-color':'#303b32','text-halo-color':'#fffdf4','text-halo-width':1.4};
    const landKind=['coalesce',['get','natural'],['get','landuse'],['get','leisure'],''];
    const landPolygon=['all',polygon,['any',['has','landuse'],['==',['get','leisure'],'park'],
      ['in',['get','natural'],['literal',[...Object.keys(OUTDOOR_LAND_COLORS),'shingle','beach','fell','glacier']]]]];
    const seasonal=['any',['==',['get','intermittent'],'yes'],['all',['has','seasonal'],['!=',['get','seasonal'],'no']]];
    layer('landcover','fill','landcover',{'fill-color':['match',landKind,...Object.entries(OUTDOOR_LAND_COLORS).flat(),'#e6e0cb'],'fill-opacity':1},visible(true),landPolygon);
    for(const {id,kinds} of OUTDOOR_LANDSCAPES)
      layer('texture-'+id,'fill','landcover',{'fill-pattern':'rockdev-texture-'+id,
        'fill-opacity':['interpolate',['linear'],['zoom'],13,.45,15,.72]},visible(topographic),['all',polygon,['in',landKind,['literal',kinds]]],MAP_OBJECT_ZOOMS.landTextures,{texture:id});
    layer('water','fill','water',{'fill-color':'#a9d2dd','fill-opacity':.85},{},polygon);
    layer('seasonal-water','line','water',{'line-color':OUTDOOR_WATER.color,'line-width':1,'line-dasharray':[...OUTDOOR_WATER.seasonalDash]},{},['all',polygon,seasonal],MAP_OBJECT_ZOOMS.seasonalWater,'seasonal');
    layer('waterways','line','water',{'line-color':OUTDOOR_WATER.color,'line-width':['interpolate',['linear'],['zoom'],8,.7,16,1.8],
      'line-dasharray':['case',seasonal,['literal',OUTDOOR_WATER.seasonalDash],['literal',[1,0]]]},{},line,undefined,'water');
    layer('boundaries','line','boundaries',{'line-color':['case',['==',['get','boundary'],'protected_area'],'#7a9470','#9b849b'],'line-width':.8,'line-dasharray':[5,3]},{},
      ['all',line,['>=',['zoom'],['case',['==',['get','boundary'],'administrative'],
        ['step',['to-number',['get','admin_level'],10],6,5,9,7,11,9,13],9]]]);
    layer('buildings','fill','buildings',{'fill-color':'#d5c5b8','fill-outline-color':'#ac9b8e'},{},polygon,MAP_OBJECT_ZOOMS.buildings);
    layer('infrastructure','line','infrastructure',{'line-color':'#77746c','line-width':1.2,'line-dasharray':[5,2]},{},line,MAP_OBJECT_ZOOMS.infrastructure);
    layer('natural-lines','line','natural',{'line-color':'#8d8273','line-width':1.5,'line-dasharray':[4,1]},{},line,MAP_OBJECT_ZOOMS.naturalLines);
    layer('barriers','line','barriers',{'line-color':'#817b73','line-width':1,'line-dasharray':[2,2]},{},line,MAP_OBJECT_ZOOMS.barriers);
    layer('gates','symbol','barriers',{}, {'icon-image':'rockdev-maki-entrance','icon-size':.7},point,MAP_OBJECT_ZOOMS.gates);
    // Historical archives put highway=via_ferrata in roads. Both archive
    // layouts use the trail control, independently of road visibility.
    for(const sourceKind of ['roads','trails'])for(const ferrata of [false,true]){
      const kind=sourceKind+(ferrata?'-via-ferrata':'');
      const enabled=ferrata?ferratas:sourceKind==='trails'?trails:Boolean(preferences.roadsEnabled);
      const tagged=ferrata?viaFerrataExpression():['!',viaFerrataExpression()];
      const way=['all',line,tagged,['>=',['zoom'],outdoorWayZoomExpression()]];
      const path=ferrata||sourceKind==='trails',width=path?mapTrailWidth():mapWayWidth(['get','highway']);
      const layout={...visible(enabled),'line-cap':'butt','line-join':'round'};
      for(const visibility of path&&!ferrata?['unknown','clear','faint'] as const:['unknown'] as const){
        const stroke=kind+(visibility==='unknown'?'':'-'+visibility);
        const filter=path&&!ferrata?['all',way,['==',mapTrailVisibility,visibility]]:way;
        if(path)layer(stroke+'-halo','line',sourceKind,{'line-color':OUTDOOR_LINE_HALO,'line-width':mapTrailWidth(1.9),'line-dasharray':mapTrailDash(ferrata,1.9,visibility)},layout,filter,10);
        layer(stroke+'-surface','line',sourceKind,{'line-color':mapSurfaceColor,...(!path?{'line-opacity':mapRoadOpacity}:{}),
          'line-width':path?mapTrailWidth(1.5):mapWayWidth(['get','highway'],true),'line-dasharray':path?mapTrailDash(ferrata,1.5,visibility):mapSurfaceDash},layout,filter,path?10:6);
        layer(stroke,'line',sourceKind,{'line-color':ferrata?OUTDOOR_VIA_FERRATA.color:['match',['get','sac_scale'],...OUTDOOR_DIFFICULTIES.flatMap(item=>[item.tag,item.color]),sourceKind==='trails'?OUTDOOR_NEUTRAL:mapRoadColor(['get','highway'])],
          ...(!path?{'line-opacity':mapRoadOpacity}:{}),
          'line-width':width,'line-dasharray':path?mapTrailDash(ferrata,1,visibility):[1,0]},layout,filter,path?10:6,ferrata?'ferrata':path?'trail':'road');
      }
      // A fine continuous cable across the rungs identifies ferratas without borrowing trail visibility.
      if(ferrata)layer(kind+'-cable','line',sourceKind,{'line-color':OUTDOOR_VIA_FERRATA.color,'line-width':1},layout,way,10);
      layer(kind+'-labels','symbol',sourceKind,labelPaint,{...labels,...visible(!expanded&&enabled&&preferences.namesEnabled),'symbol-placement':'line'},['all',line,tagged,['has','name']],sourceKind==='roads'&&!ferrata?MAP_OBJECT_ZOOMS.streetNames:MAP_OBJECT_ZOOMS.trailNames);
    }
    const sourceName=['case',['!=',['coalesce',['get','name'],''],''],['get','name'],['coalesce',['get','name:pt'],'']];
    const sourceKind=['coalesce',['get','kind_detail'],['get','kind'],['get','amenity'],['get','tourism'],['get','natural'],''];
    layer('pois','symbol','pois',labelPaint,{...labels,...visible(!expanded&&preferences.poisEnabled&&preferences.namesEnabled),'text-field':sourceName,
      'symbol-sort-key':['coalesce',['get','rank'],50]},['all',poiCategoryFilter(preferences.poiCategories),['!=',sourceName,''],['<=',['coalesce',['get','min_zoom'],12],['zoom']]],10);
    layer('poi-symbols','symbol','pois',{}, {...visible(!expanded&&preferences.poisEnabled),
      'icon-image':['concat','rockdev-maki-',['match',sourceKind,...Object.entries(OSM_AMENITY_SYMBOLS).flat(),'']],
      'icon-size':.75,'icon-padding':4,'icon-pitch-alignment':'viewport','icon-rotation-alignment':'viewport'},
      ['all',poiCategoryFilter(preferences.poiCategories),['==',sourceName,''],['in',sourceKind,['literal',Object.keys(OSM_AMENITY_SYMBOLS)]],['<=',['coalesce',['get','min_zoom'],15],['zoom']]],MAP_OBJECT_ZOOMS.unnamedPois);
    const group=['get','label_group'],text=['get','label_text'];
    const controls=['all',['<=',['get','display_min_zoom'],['zoom']],['<',['zoom'],['min',['get','display_max_zoom'],osmGeographicMaximumZoomExpression()]],
      ...(geographicFallback?[['==',osmGeographicMaximumZoomExpression(),24]]:[]),
      ['case',viaFerrataExpression(),ferratas,['all',['any',['!=',group,'roads'],Boolean(preferences.roadsEnabled)],['any',['!=',group,'trails'],trails]]],
      ['any',['!=',group,'pois'],['all',preferences.poisEnabled,poiCategoryFilter(preferences.poiCategories)]]];
    for(const sourceLayer of ['label_points','label_lines']){
      const placement=sourceLayer==='label_lines'?'line':'point';
      layer(sourceLayer+'-text','symbol',sourceLayer,{'text-color':['get','color'],'text-halo-color':'#fffdf4','text-halo-width':1.5},
        {...visible(expanded&&preferences.namesEnabled),'text-field':text,'text-font':['case',['==',['get','italic'],true],['literal',[OSM_LABEL_ITALIC_FONT]],['literal',[OSM_LABEL_FONT]]],
          'text-size':12,'text-max-width':14,'text-padding':4,'text-keep-upright':true,'text-pitch-alignment':'viewport',
          'text-offset':['case',['==',['get','label_class'],'address'],['literal',[0,2.3]],['literal',[0,0]]],
          'symbol-placement':placement,'symbol-sort-key':['get','priority'],'text-max-angle':35,'symbol-spacing':300},
        ['all',controls,['!=',text,''],...(sourceLayer==='label_lines'?[['!=',['get','label_class'],'boundary'],['!', ['has','boundary']],['==',osmGeographicMaximumZoomExpression(),24]]:[])]);
      layer(sourceLayer+'-symbols','symbol',sourceLayer,{},
        {...visible(expanded&&preferences.poisEnabled),'icon-image':['concat','rockdev-maki-',['get','symbol']],
          'icon-size':.75,'icon-padding':4,'icon-pitch-alignment':'viewport','icon-rotation-alignment':'viewport','symbol-sort-key':['get','priority']},
        ['all',controls,['==',group,'pois'],['==',text,''],['has','symbol']],MAP_OBJECT_ZOOMS.unnamedPois);
    }
  }
  return layers as unknown as LayerSpecification[];
}
export function applyOutdoorMap(map:MapLibreMap,catalog:MapCatalog|undefined,preferences:MapAnnotationPreferences,trails:boolean,topographic:boolean){
  if(!catalog)return;
  for(const layer of outdoorMapLayers(catalog,preferences,trails,topographic)){
    if(!map.getLayer(layer.id)){if('source' in layer&&map.getSource(String(layer.source)))map.addLayer(layer);else continue;}
    map.setLayoutProperty(layer.id,'visibility',layer.layout?.visibility??'visible');
    if(layer.type==='symbol'&&layer.layout?.['text-field']!==undefined)map.setLayoutProperty(layer.id,'text-field',layer.layout['text-field']);
    if('filter' in layer)map.setFilter(layer.id,layer.filter);
  }
}
export function installOutdoorImages(map:MapLibreMap){
  const icons=new Map<string,()=>ImageData|undefined>(),textures=new Map<string,()=>ImageData|undefined>();
  for(const [symbol,paths] of Object.entries(MAKI_PATHS)){
    icons.set('rockdev-maki-'+symbol,()=>{
    const canvas=document.createElement('canvas');canvas.width=30;canvas.height=30;const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return;
    context.scale(2,2);context.fillStyle='#4b5860';for(const path of paths)context.fill(new Path2D(path));
    return context.getImageData(0,0,30,30);});
  }
  for(const category of ROCKDEV_POI_CATEGORIES)for(const [icon,path] of Object.entries(OUTDOOR_PICTOGRAMS)){
    icons.set('rockdev-outdoor-'+category+'-'+icon,()=>{
    const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return;
    context.fillStyle='#fffdf7';context.beginPath();context.roundRect(1,1,30,30,6);context.fill();
    context.strokeStyle=OUTDOOR_CATEGORY_COLORS[category];context.lineWidth=1.8;context.stroke();context.translate(2,2);context.stroke(new Path2D(path));
    return context.getImageData(0,0,32,32);});
  }
  for(const landscape of OUTDOOR_LANDSCAPES){
    textures.set('rockdev-texture-'+landscape.id,()=>{
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;const context=canvas.getContext('2d',{willReadFrequently:true});if(!context)return;
    context.scale(2,2);context.strokeStyle=landscape.ink;context.lineWidth=1.15;context.lineCap='round';context.lineJoin='round';
    for(const [x,y] of [[6,6],[38,38]] as const){context.save();context.translate(x,y);context.stroke(new Path2D(landscape.path));context.restore();}
    return context.getImageData(0,0,128,128);});
  }
  installDemandImages(map,icons,false,1);installDemandImages(map,textures,false,2);
}
