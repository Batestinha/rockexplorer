import type {MapCatalog,MapSource} from "./presentation-types.js";
export type MapLayerVisibility="visible"|"none";
export function baseLayerPrefix(sourceId: string): string {
  return `rockdev-base:${sourceId}:`;
}

export function overlayLayerPrefix(sourceId: string): string {
  return `rockdev-overlay:${sourceId}:`;
}

export function baseLayerIds(source: MapSource): string[] {
  const prefix = baseLayerPrefix(source.sourceId);
  if (source.kind !== "VECTOR_PMTILES") {
    return (source.role === "SATELLITE_BASEMAP" || source.role === "IMAGERY_BASEMAP") && !usesVectorFallback(source)
      ? [`${prefix}raster`, `${prefix}coverage-mask`]
      : [`${prefix}raster`];
  }
  if (source.sourceLayer) return [`${prefix}generic`];
  return source.vectorSchema === "PROTOMAPS"
    ? ["earth", "landcover", "landuse", "water", "water-lines", "buildings", "boundaries", "roads"]
      .map((name) => `${prefix}${name}`)
    : ["landcover", "landuse", "park", "water", "waterway", "buildings", "boundaries", "roads"]
      .map((name) => `${prefix}${name}`);
}

export function usesVectorFallback(source:MapSource):boolean {
  return source.kind==='XYZ_RASTER'&&source.role==='IMAGERY_BASEMAP';
}
export function visibleBaseSourceIds(catalog:MapCatalog,selectedId:string|undefined):Set<string> {
  const defaultId=catalog.sources.find(source=>source.role==='VECTOR_BASEMAP')?.sourceId;
  const ids=new Set(selectedId?[selectedId]:defaultId?[defaultId]:[]);
  const selected=catalog.sources.find(source=>source.sourceId===selectedId);
  if(selected&&(usesVectorFallback(selected)||'outdoorContract' in selected)) {
    const vector=catalog.sources.find(source=>source.role==='VECTOR_BASEMAP'&&!('outdoorContract' in source));
    if(vector)ids.add(vector.sourceId);
  }
  return ids;
}

export function overlayLayerIds(source: MapSource): string[] {
  const prefix = overlayLayerPrefix(source.sourceId);
  if (source.role === "LIDAR_SLOPE") return [`${prefix}slope`];
  if (source.role === "LIDAR_CONTOURS") return [`${prefix}contours`, `${prefix}contour-labels`];
  if (source.role === "GEOLOGY_OVERLAY") return [`${prefix}geology`];
  if (source.role === "TRAIL_OVERLAY") {
    return [`${prefix}casing`, `${prefix}trails`, `${prefix}labels`];
  }
  return [];
}

export function mapSelectionVisibilityOperations(
  catalog: MapCatalog,
  baseSourceId: string | undefined,
  overlaySourceIds: readonly string[],
): Array<{ layerId: string; visibility: MapLayerVisibility }> {
  const operations: Array<{ layerId: string; visibility: MapLayerVisibility }> = [];
  const selectedOverlays = new Set(overlaySourceIds);
  for (const source of catalog.sources) {
    if (source.role !== "VECTOR_BASEMAP" &&
        source.role !== "SATELLITE_BASEMAP" && source.role !== "IMAGERY_BASEMAP") continue;
    for (const layerId of baseLayerIds(source)) operations.push({ layerId, visibility: "none" });
  }
  for(const selected of catalog.sources.filter(source=>visibleBaseSourceIds(catalog,baseSourceId).has(source.sourceId))) {
  if (selected.role === "VECTOR_BASEMAP" ||
      selected.role === "SATELLITE_BASEMAP" || selected.role === "IMAGERY_BASEMAP") {
    for (const layerId of baseLayerIds(selected)) operations.push({ layerId, visibility: "visible" });
  }
  }
  for (const source of catalog.sources) {
    if (source.role !== "LIDAR_SLOPE" && source.role !== "LIDAR_CONTOURS" &&
        source.role !== "TRAIL_OVERLAY" && source.role !== "GEOLOGY_OVERLAY") continue;
    for (const layerId of overlayLayerIds(source)) {
      operations.push({
        layerId,
        visibility: selectedOverlays.has(source.sourceId) ? "visible" : "none",
      });
    }
  }
  return operations;
}

export function siteMapStyleIdentity(
  catalogVersion: string | undefined,
): string {
  return catalogVersion ?? "";
}

