import type {StyleSpecification} from 'maplibre-gl';
import {MAP_OBJECT_ZOOMS} from './zoom-levels.js';
import {displayedSourceMinimumZoom} from './source-zoom.js';
import type {MapCatalog,MapSource,MapStylePorts} from './presentation-types.js';
import {OUTDOOR_LAND_COLORS,OUTDOOR_WATER,OUTDOOR_OFFICIAL_ROUTE,OUTDOOR_LINE_HALO,viaFerrataExpression} from './vocabulary.js';
import {outdoorMapLayers,outdoorSources} from './outdoor-map-style.js';
import {outsideOutdoorFilter} from './outdoor-sources.js';
import {baseLayerPrefix,overlayLayerPrefix,visibleBaseSourceIds,usesVectorFallback,type MapLayerVisibility} from './layer-selection.js';
import {MAP_FONT,MAP_GLYPH_URL,DEFAULT_MAP_ANNOTATIONS,mapAnnotationLayers,type MapAnnotationPreferences} from './map-annotations.js';
import {RESTRICTED_TRAIL_CASING,trailPresentation} from './presentation-registry.js';
function sourceName(_catalog: MapCatalog, source: MapSource): string {
  return `rockdev-map-${source.sourceId}`;
}

function visibility(selected: boolean): { visibility: MapLayerVisibility } {
  return { visibility: selected ? "visible" : "none" };
}

function coverageMask(source: MapSource): GeoJSON.Feature<GeoJSON.MultiPolygon> {
  const polygons = source.coverage.type === "Polygon"
    ? [source.coverage.coordinates]
    : source.coverage.coordinates;
  const world: [number, number][] = [
    [-180, -85.05112878], [180, -85.05112878],
    [180, 85.05112878], [-180, 85.05112878], [-180, -85.05112878],
  ];
  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "MultiPolygon",
      coordinates: [
        [world, ...polygons.map((polygon) => polygon[0]!)],
        ...polygons.flatMap((polygon) => polygon.slice(1).map((hole) => [hole])),
      ],
    },
  };
}

export function buildCatalogStyle(
  catalog:MapCatalog|undefined,baseSourceId:string|undefined,overlaySourceIds:readonly string[],ports:MapStylePorts,
  annotations:MapAnnotationPreferences=DEFAULT_MAP_ANNOTATIONS,_hillshadeEnabled=false,
):StyleSpecification {
  const style: Record<string, unknown> = {
    version: 8,
    glyphs: ports.glyphs??MAP_GLYPH_URL,
    light: { anchor: "viewport", color: "#ffffff", intensity: 0.25, position: [1.15, 210, 40] },
    sources: {},
    layers: [{ id: "background", type: "background", paint: { "background-color": "#e8ede9" } }],
  };
  if (!catalog) return style as unknown as StyleSpecification;
  catalog={...catalog,sources:catalog.sources.map(source=>({...source,minimumZoom:displayedSourceMinimumZoom(source)}))};
  const sources = style.sources as Record<string, unknown>;
  const layers = style.layers as Record<string, unknown>[];
  // Keep DEM sources resident so interaction-mode toggles can change terrain
  // without replacing the MapLibre instance or resetting its camera.
  const selected=catalog.sources.filter(source=>[
    'VECTOR_BASEMAP','SATELLITE_BASEMAP','IMAGERY_BASEMAP','LIDAR_DEM','LIDAR_SLOPE','LIDAR_CONTOURS','TRAIL_OVERLAY','AUTHORITY_ROUTES','GEOLOGY_OVERLAY',
  ].includes(source.role)&&ports.available?.(source)!==false);
  const selectedOverlays = new Set(overlaySourceIds);
  const dems = selected.filter(source=>source.kind==="RASTER_DEM_PMTILES");

  for(const source of selected){
    const specification={...ports.source(source),minzoom:source.minimumZoom,maxzoom:source.maximumZoom};
    // Overzoom the archive's last DEM tile instead of requesting absent tiles.
    sources[sourceName(catalog,source)]=specification.type==='raster-dem'
      ?{...specification,minzoom:source.minimumZoom,maxzoom:source.maximumZoom}:specification;
  }

  const bases = selected.filter((source) => source.role === "VECTOR_BASEMAP" ||
    source.role === "SATELLITE_BASEMAP" || source.role === "IMAGERY_BASEMAP");
  for (const vectorBase of bases.filter((source) => source.kind === "VECTOR_PMTILES")) {
    const source = sourceName(catalog, vectorBase);
    const prefix = baseLayerPrefix(vectorBase.sourceId);
    const layout = visibility(visibleBaseSourceIds(catalog,baseSourceId).has(vectorBase.sourceId));
    if('outdoorContract' in vectorBase)continue;
    if (vectorBase.sourceLayer) {
      layers.push({
        id: `${prefix}generic`, type: "line", source, "source-layer": vectorBase.sourceLayer,
        layout,
        paint: { "line-color": "#6f746f", "line-width": 1 },
      });
    } else if (vectorBase.vectorSchema === "PROTOMAPS") {
      layers.push(
        { id: `${prefix}earth`, type: "fill", source, "source-layer": "earth", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#e8e4d8" } },
        { id: `${prefix}landcover`, type: "fill", source, "source-layer": "landcover", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": ['match',['get','kind'],...Object.entries({...OUTDOOR_LAND_COLORS,crop:OUTDOOR_LAND_COLORS.farmland,barren:OUTDOOR_LAND_COLORS.bare_rock}).flat(),'#e6e0cb'], "fill-opacity": 1 } },
        { id: `${prefix}landuse`, type: "fill", source, "source-layer": "landuse", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": ['match',['get','kind'],...Object.entries({...OUTDOOR_LAND_COLORS,
            cropland:OUTDOOR_LAND_COLORS.farmland,crop:OUTDOOR_LAND_COLORS.farmland,
            barren:OUTDOOR_LAND_COLORS.bare_rock,nature_reserve:OUTDOOR_LAND_COLORS.wood}).flat(),'#e4e2d5'], "fill-opacity": 1 } },
        { id: `${prefix}water`, type: "fill", source, "source-layer": "water", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#a9cfdf" } },
        { id: `${prefix}water-lines`, type: 'line', source, 'source-layer': 'water', layout,
          filter: ['==', ['geometry-type'], 'LineString'],
          paint: {'line-color':OUTDOOR_WATER.color,'line-width':['interpolate',['linear'],['zoom'],7,0.5,14,1.8]} },
        { id: `${prefix}buildings`, type: "fill", source, "source-layer": "buildings", minzoom: MAP_OBJECT_ZOOMS.buildings, layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#d4ccc1", "fill-outline-color": "#c1b8aa" } },
        { id: `${prefix}boundaries`, type: "line", source, "source-layer": "boundaries", layout,
          paint: { "line-color": "#9b968e", "line-width": 0.8, "line-dasharray": [3, 2] } },
        { id: `${prefix}roads`, type: "line", source, "source-layer": "roads", layout,
          // Road and trail geometry belongs to independently controlled overlays.
          filter:['in', ['get','kind'], ['literal',['rail','railway','ferry']]],
          paint: {
            "line-color": ["match", ["get", "kind"], "highway", "#d08f63",
              "major_road", "#d7a16e", "#ffffff"],
            "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.5, 12, 1.5, 15, 4],
          } },
      );
    } else {
      layers.push(
        { id: `${prefix}landcover`, type: "fill", source, "source-layer": "landcover", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#dde8d2", "fill-opacity": 0.7 } },
        { id: `${prefix}landuse`, type: "fill", source, "source-layer": "landuse", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#e7e4d8", "fill-opacity": 0.55 } },
        { id: `${prefix}park`, type: "fill", source, "source-layer": "park", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#d5e8cd", "fill-opacity": 0.75 } },
        { id: `${prefix}water`, type: "fill", source, "source-layer": "water", layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#a9cfdf" } },
        { id: `${prefix}waterway`, type: "line", source, "source-layer": "waterway", layout,
          paint: { "line-color": OUTDOOR_WATER.color, "line-width": 1.2 } },
        { id: `${prefix}buildings`, type: "fill", source, "source-layer": "building", minzoom: MAP_OBJECT_ZOOMS.buildings, layout,
          filter: ['==', ['geometry-type'], 'Polygon'],
          paint: { "fill-color": "#d4ccc1", "fill-outline-color": "#c1b8aa" } },
        { id: `${prefix}boundaries`, type: "line", source, "source-layer": "boundary", layout,
          paint: { "line-color": "#9b968e", "line-width": 0.8, "line-dasharray": [3, 2] } },
        { id: `${prefix}roads`, type: "line", source, "source-layer": "transportation", layout,
          paint: {
            "line-color": ["match", ["get", "class"], "motorway", "#d08f63", "trunk", "#d7a16e", "#ffffff"],
            "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.5, 12, 1.5, 16, 5],
          } },
      );
    }
  }
  const outdoor=outdoorMapLayers({...catalog,sources:selected} as MapCatalog,annotations,overlaySourceIds.some(id=>outdoorSources(catalog).some(source=>source.sourceId===id)),_hillshadeEnabled);
  const outdoorBackground=outdoor.filter(layer=>layer.id.endsWith(':landcover')||layer.id.includes(':texture-'));
  layers.push(...outdoorBackground.filter(layer=>layer.id.endsWith(':landcover')) as unknown as Record<string,unknown>[]);
  // Shade above the coloured ground, below landscape glyphs, imagery, contours
  // and ways. Stronger relief must not wash out navigation or elevation labels.
  for (const dem of dems) {
    const source = sourceName(catalog, dem);
    const hillshadeSource = `${source}-hillshade`;
    // Terrain and hillshade prepare tiles differently but share PMTiles bytes.
    sources[hillshadeSource] = { ...(sources[source] as Record<string, unknown>) };
    layers.push({
      id: `terrain-hillshade-${dem.sourceId}`, type: "hillshade", source: hillshadeSource,
      paint: { "hillshade-exaggeration": ["interpolate",["linear"],["zoom"],10,0.2,13,0.85], "hillshade-shadow-color": "#34463d",
        "hillshade-highlight-color": "#fff5da", "hillshade-accent-color": "#59634d",
        "hillshade-illumination-anchor": "map", "hillshade-illumination-direction": 315 },
      layout: { visibility: ports.hillshade?"visible":"none" },
    });
  }
  layers.push(...outdoorBackground.filter(layer=>layer.id.includes(':texture-')) as unknown as Record<string,unknown>[]);
  // Soften the regional vector backdrop below imagery, routes, text and pins.
  layers.push({id:'overview-paper',type:'background',maxzoom:13,
    paint:{'background-color':'#f6f9fa','background-opacity':['interpolate',['linear'],['zoom'],10,.26,13,0]}});
  for (const base of bases.filter((source) => source.kind !== "VECTOR_PMTILES")) {
    const prefix = baseLayerPrefix(base.sourceId);
    const layout = visibility(base.sourceId === baseSourceId);
    layers.push({
      id: `${prefix}raster`, type: "raster", source: sourceName(catalog, base), layout,
      paint: { "raster-fade-duration": 0 },
    });
    if ((base.role === "SATELLITE_BASEMAP" || base.role === "IMAGERY_BASEMAP") && !usesVectorFallback(base)) {
      const maskSource = `rockdev-base-mask:${base.sourceId}`;
      sources[maskSource] = { type: "geojson", data: coverageMask(base) };
      layers.push({
        id: `${prefix}coverage-mask`, type: "fill", source: maskSource, layout,
        paint: { "fill-color": "#e8ede9", "fill-opacity": 1 },
      });
    }
  }

  const overlays = selected.filter((source) => source.role === "LIDAR_SLOPE" ||
    source.role === "LIDAR_CONTOURS" || source.role === "TRAIL_OVERLAY" ||
    source.role === "GEOLOGY_OVERLAY" || source.role === "AUTHORITY_ROUTES");
  for (const overlay of overlays) {
    const source = sourceName(catalog, overlay);
    const prefix = overlayLayerPrefix(overlay.sourceId);
    const layout = visibility(selectedOverlays.has(overlay.sourceId));
    if (overlay.role === "LIDAR_SLOPE") {
      layers.push({
        id: `${prefix}slope`, type: "raster", source, layout,
        paint: { "raster-opacity": 0.58, "raster-fade-duration": 0 },
      });
    } else if (overlay.role === "GEOLOGY_OVERLAY" && overlay.kind === "GEOLOGY_RASTER_PMTILES") {
      layers.push({
        id: `${prefix}geology`, type: "raster", source, layout,
        paint: { "raster-opacity": overlay.initialOpacity, "raster-fade-duration": 0 },
      });
    } else if (overlay.role === "LIDAR_CONTOURS" && overlay.kind === "VECTOR_PMTILES") {
      layers.push({
        id: `${prefix}contours`, type: "line", source, layout,
        "source-layer": overlay.sourceLayer ?? "contours",
        paint: {
          "line-color": "#8b694a", "line-opacity": ['interpolate',['linear'],['zoom'],8,.28,10,.42,12,.6,15,.72],
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, ["case",["==",["get","interval"],100],0.35,0.25],11,["case",["==",["get","interval"],100],0.6,0.35],17,["case",["==",["get","interval"],100],1.6,0.8]],
        },
      });
      layers.push({id:`${prefix}contour-labels`,type:'symbol',source,'source-layer':overlay.sourceLayer??'contours',minzoom:MAP_OBJECT_ZOOMS.contourLabels,
        filter:['all',['has','elevation'],['>=',['coalesce',['get','interval'],0],50]],
        layout:{...layout,'symbol-placement':'line','symbol-spacing':300,'text-field':['concat',['to-string',['round',['get','elevation']]],' m'],
          'text-font':[MAP_FONT],'text-size':10,'text-max-angle':25},
        paint:{'text-color':'#795a3f','text-halo-color':'#fffbea','text-halo-width':1.2}});
    } else if (overlay.role === "AUTHORITY_ROUTES") {
      layers.push({id:`${prefix}routes-halo`,type:'line',source,'source-layer':overlay.sourceLayer??'routes',
        minzoom:Math.max(MAP_OBJECT_ZOOMS.officialRoutes,overlay.minimumZoom),layout,filter:['==',['geometry-type'],'LineString'],
        paint:{'line-color':OUTDOOR_LINE_HALO,'line-width':5.4,'line-dasharray':OUTDOOR_OFFICIAL_ROUTE.dash.map(n=>n/1.8)}});
      layers.push({id:`${prefix}routes`,type:'line',source,'source-layer':overlay.sourceLayer??'routes',
        minzoom:Math.max(MAP_OBJECT_ZOOMS.officialRoutes,overlay.minimumZoom),layout,filter:['==',['geometry-type'],'LineString'],
        paint:{'line-color':OUTDOOR_OFFICIAL_ROUTE.color,'line-width':3,'line-dasharray':[...OUTDOOR_OFFICIAL_ROUTE.dash]}});
    } else if (overlay.role === "TRAIL_OVERLAY" && overlay.kind === "VECTOR_TRAILS_PMTILES") {
      const paths=['case',viaFerrataExpression(),annotations.viaFerratasEnabled??selectedOverlays.has(overlay.sourceId),annotations.trailsEnabled??selectedOverlays.has(overlay.sourceId)];
      layers.push(
        {
          id: `${prefix}casing`, type: "line", source, layout,
          filter:paths,
          "source-layer": overlay.sourceLayer, minzoom: Math.max(MAP_OBJECT_ZOOMS.trails,overlay.minimumZoom),
          paint: {
            "line-color": ["case",
              ["in", ["get", "accessClass"], ["literal", ["PRIVATE", "PROHIBITED"]]],
              RESTRICTED_TRAIL_CASING, "#402c16"],
            "line-width": ["interpolate", ["linear"], ["zoom"], 12, 1.2, 16, 5.2, 19, 8],
            "line-opacity": 0.88,
          },
        },
        {
          id: `${prefix}trails`, type: "line", source, layout,
          filter:paths,
          "source-layer": overlay.sourceLayer, minzoom: Math.max(MAP_OBJECT_ZOOMS.trails,overlay.minimumZoom),
          paint: {
            "line-color": ["match", ["get", "trailClass"],
              "TRACK", trailPresentation.TRACK.color,
              "BRIDLEWAY", trailPresentation.BRIDLEWAY.color,
              "STEPS", trailPresentation.STEPS.color,
              "UNPAVED_ROAD", trailPresentation.UNPAVED_ROAD.color,
              "FOOTWAY", trailPresentation.FOOTWAY.color,
              trailPresentation.PATH.color],
            "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.7, 16, 3.2, 19, 5],
            "line-dasharray": ["match", ["get", "trailClass"],
              "PATH", ["literal", [...trailPresentation.PATH.dash]],
              "FOOTWAY", ["literal", [...trailPresentation.FOOTWAY.dash]],
              "TRACK", ["literal", [...trailPresentation.TRACK.dash]],
              "BRIDLEWAY", ["literal", [...trailPresentation.BRIDLEWAY.dash]],
              "STEPS", ["literal", [...trailPresentation.STEPS.dash]],
              "UNPAVED_ROAD", ["literal", [...trailPresentation.UNPAVED_ROAD.dash]],
              ["literal", [...trailPresentation.PATH.dash]]],
          },
        },
        {
          id: `${prefix}labels`, type: "symbol", source,
          "source-layer": overlay.sourceLayer, minzoom: MAP_OBJECT_ZOOMS.trailNames,
          filter: ['all',["has", "name"],paths],
          layout: {
            ...layout,
            "symbol-placement": "line",
            "text-field": ["get", "name"],
            "text-font": [MAP_FONT],
            "text-size": 11,
            "text-max-angle": 35,
          },
          paint: { "text-color": "#312719", "text-halo-color": "#fff8dc", "text-halo-width": 1.2 },
        },
      );
    }
  }
  // Terrain and hillshade are selected from the actual viewport after style
  // initialization. An arbitrary first BASE source may be on another island,
  // and must not become an uncached prerequisite for opening an offline pack.
  const residentCatalog={...catalog,sources:selected} as MapCatalog;
  layers.push(...outdoor.filter(layer=>!outdoorBackground.includes(layer)) as unknown as Record<string,unknown>[]);
  if(outdoor.length){
    for(let i=layers.length-1;i>=0;i--){const layer=layers[i]!;
      // Keep overview cover until detailed polygons exist at zoom 7. Exclude
      // overlapping context geometry, including merged features that cross
      // coverage boundaries, instead of redrawing them over outdoor detail.
      if(String(layer.id).startsWith('rockdev-base:')&&['landcover','landuse','park','buildings'].some(id=>String(layer.id).endsWith(':'+id))){
        layer.filter=outsideOutdoorFilter(residentCatalog,layer.filter,String(layer.id).endsWith(':buildings')?13:7);continue;
      }
      if(String(layer.id).startsWith('rockdev-base:')&&String(layer.id).endsWith(':water')){
        layer.filter=['all',['==',['geometry-type'],'Polygon'],['any',['in',['get','kind'],['literal',['ocean','sea','bay']]],outsideOutdoorFilter(residentCatalog,undefined,7)]];continue;
      }
      if(String(layer.id).startsWith('rockdev-base:')&&['landcover','landuse','water','water-lines','waterway','buildings','boundaries','roads'].some(id=>String(layer.id).endsWith(':'+id))||
        selected.some(source=>source.role==='TRAIL_OVERLAY'&&String(layer.id).startsWith(overlayLayerPrefix(source.sourceId))))layer.filter=outsideOutdoorFilter(residentCatalog,layer.filter);
    }
  }
  layers.push(...mapAnnotationLayers(residentCatalog, annotations) as unknown as Record<string, unknown>[]);
  const officialPrefixes=selected.filter(source=>source.role==='AUTHORITY_ROUTES').map(source=>overlayLayerPrefix(source.sourceId));
  const official=layers.filter(layer=>officialPrefixes.some(prefix=>String(layer.id).startsWith(prefix)));
  for(const layer of official){layers.splice(layers.indexOf(layer),1);layers.push(layer);}
  return style as unknown as StyleSpecification;
}

