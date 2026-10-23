import type {ReactNode} from 'react';
export function MapControls({toolbar,legend,layers}:{toolbar:ReactNode;legend:ReactNode;layers:ReactNode}){
  return <div className="rockexplorer-map-controls workspace-map-controls">{toolbar}<div className="rockexplorer-panel-switches map-panel-switches">{legend}{layers}</div></div>;
}
