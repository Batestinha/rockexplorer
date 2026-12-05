/** Inspect the real mounted camera and source. Playwright serializes this
 * function, so it must not rely on module-scoped helpers. A missing/empty
 * source, off-viewport positive, or wrong known point is never a pass. */
export async function pendingMapControl(mounted,{host,cliff,route,point}){
  const canvas=mounted.getCanvas(),projected=mounted.project(point);
  const viewport={width:canvas.clientWidth,height:canvas.clientHeight};
  const pointInViewport=Number.isFinite(projected.x)&&Number.isFinite(projected.y)&&
    projected.x>=0&&projected.y>=0&&projected.x<viewport.width&&projected.y<viewport.height;
  const source=await mounted.getSource('rockdev-places')?.getData();
  const features=source?.type==='FeatureCollection'&&Array.isArray(source.features)?source.features:[];
  const known=features.filter(feature=>feature.properties?.id===host);
  const coordinates=known.length===1&&known[0].geometry?.type==='Point'?known[0].geometry.coordinates:null;
  const exactKnownPoint=Array.isArray(coordinates)&&coordinates.length>=2&&coordinates[0]===point[0]&&coordinates[1]===point[1];
  const forbidden=features.filter(feature=>feature.properties?.id===cliff||feature.properties?.id===route).map(feature=>feature.properties.id);
  return {viewport,projected:{x:projected.x,y:projected.y},pointInViewport,exactKnownPoint,forbidden,
    verified:pointInViewport&&exactKnownPoint&&forbidden.length===0};
}
