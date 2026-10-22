import type {HTMLAttributes,RefObject} from 'react';
export function MapCanvas({containerRef,className='',...props}:HTMLAttributes<HTMLDivElement>&{containerRef:RefObject<HTMLDivElement|null>}){
  return <div ref={containerRef} role="region" {...props} className={`rockexplorer-map-canvas ${className}`}/>;
}
