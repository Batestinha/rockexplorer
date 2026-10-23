import {osmMapHit,type MapHit} from './map-hits.js';
/** The layer vocabulary and picking rules travel together with the style. */
export function osmFeatureHit(feature:{id?:string|number|undefined;layer:{id:string};geometry:GeoJSON.Geometry;properties:Record<string,unknown>|null}):MapHit|undefined {
  const layer=feature.layer.id,p=feature.properties??{},id=String(p.id??feature.id??'');
  if(layer.startsWith('rockdev-outdoor:')){
    if(/:(roads|trails)(-via-ferrata)?(-surface|-labels)?$/u.test(layer))return osmMapHit(layer.includes(':roads')?'ROAD':'TRAIL',id,feature.geometry,p);
    if(layer.endsWith(':buildings'))return osmMapHit('BUILDING',id,feature.geometry,p);
    if(/:label_(points|lines)-(text|symbols)$/u.test(layer))return osmMapHit(p.label_group==='roads'?'ROAD':p.label_group==='trails'?'TRAIL':'POI',id,feature.geometry,p);
    if(/:(pois|poi-symbols|gates|barriers|natural-lines|waterways|infrastructure|boundaries)$/u.test(layer))return osmMapHit('POI',id,feature.geometry,p);
  }else if(layer.endsWith('roads-fill')||layer.endsWith('roads-casing'))return osmMapHit('ROAD',id,feature.geometry,p);
  else if(layer.endsWith('trails'))return osmMapHit('TRAIL',id,feature.geometry,p);
  else if(layer.endsWith('poi-icons')||layer.endsWith('poi-labels'))return osmMapHit('POI',id,feature.geometry,p);
  else if(layer.endsWith('buildings-3d'))return osmMapHit('BUILDING',id,feature.geometry,p);
}
