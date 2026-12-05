/** Test-side discovery only. Return a handle to the visible mounted map, never
 * serialize React state or add a production inspection hook. Self-contained so
 * Playwright can pass this function directly to evaluateHandle. */
export function findMountedAccessMap(scope=document){
  const sourceId=typeof scope==='string'?scope:'rockdev-access-overlay';
  if(typeof scope==='string')scope=document;
  if(scope!==document&&!(scope instanceof HTMLElement))throw Error('Mounted access map scope');
  const visible=element=>{
    if(!(element instanceof HTMLElement)||!element.isConnected)return false;
    const box=element.getBoundingClientRect(),style=getComputedStyle(element);
    return box.width>0&&box.height>0&&box.bottom>0&&box.right>0&&box.top<innerHeight&&box.left<innerWidth&&
      style.display!=='none'&&style.visibility!=='hidden';
  };
  const canvases=[...scope.querySelectorAll('canvas.maplibregl-canvas')].filter(visible);
  if(!canvases.length||canvases.length>8)throw Error('Mounted access map canvas bound');
  const fibers=new Set(),maps=new Set();let visited=0;
  for(const canvas of canvases){
    let element=canvas;
    for(let parent=0;element&&parent<64;parent++,element=element.parentElement){
      const key=Object.keys(element).find(name=>name.startsWith('__reactFiber$'));
      let fiber=key?element[key]:undefined;
      for(let depth=0;fiber&&depth<256;depth++,fiber=fiber.return){
        if(fibers.has(fiber))continue;
        fibers.add(fiber);if(++visited>4096)throw Error('Mounted access map fiber bound');
        const hooks=new Set();let hook=fiber.memoizedState;
        for(let count=0;hook&&count<256;count++,hook=hook.next){
          if(hooks.has(hook))break;hooks.add(hook);
          const map=hook.memoizedState?.current;
          if(!map||typeof map.getContainer!=='function'||typeof map.getCanvas!=='function'||
            typeof map.getStyle!=='function'||typeof map.getSource!=='function'||
            typeof map.queryRenderedFeatures!=='function'||typeof map.project!=='function')continue;
          const container=map.getContainer();
          if(!visible(container)||!container.contains(canvas)||map.getCanvas()!==canvas)continue;
          const source=map.getSource(sourceId),layers=map.getStyle()?.layers;
          if(typeof source?.getData!=='function'||!Array.isArray(layers)||
            !layers.some(layer=>layer.source===sourceId&&(sourceId!=='rockdev-access-overlay'||layer.id==='rockdev-access-paths')))continue;
          maps.add(map);
        }
      }
    }
  }
  if(maps.size!==1)throw Error('Expected one visible mounted access map');
  return [...maps][0];
}
