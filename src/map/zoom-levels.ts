/** Every zoom at which a map object starts to appear, for every map engine.
 * Per-feature minimums in the map data can only delay an object past its level.
 * Add a new object here rather than giving a layer its own number. */
export const MAP_ZOOM_LEVELS={overview:6,terrain:10,local:13,closeUp:15} as const;
const {overview,terrain,local,closeUp}=MAP_ZOOM_LEVELS;
export const MAP_OBJECT_ZOOMS={
  roads:overview,
  trails:terrain,officialRoutes:terrain,outdoorDetail:terrain,namedPois:terrain,
  streetNames:local,buildings:local,contourLabels:local,infrastructure:local,naturalLines:local,seasonalWater:local,landTextures:local,routeLabels:local,
  barriers:closeUp,gates:closeUp,buildings3d:closeUp,unnamedPois:closeUp,trailNames:closeUp,
} as const;
