import {useLayoutEffect,useRef,type ReactNode,type Ref} from 'react';
import {ExplorerToolbar,type ExplorerToolbarProps} from './ExplorerToolbar.js';
export type ExplorerWorkspaceProps=ExplorerToolbarProps&{
  map:ReactNode;list:ReactNode;panels?:ReactNode;className?:string;workspaceRef?:Ref<HTMLDivElement>;
};
/** The common browse surface. Both views stay mounted to preserve camera and list position. */
export function ExplorerWorkspace({map,list,panels,className='',workspaceRef,...toolbar}:ExplorerWorkspaceProps){
  const root=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const element=root.current,bar=element?.querySelector('[data-explorer-toolbar]');if(!element||!bar)return;
    const resize=()=>element.style.setProperty('--explorer-top',`${bar.getBoundingClientRect().height+24}px`);
    resize();const observer=new ResizeObserver(resize);observer.observe(bar);return()=>observer.disconnect();
  },[]);
  return <div ref={root} className={`rockexplorer-workspace ${className}`} data-explorer-view={toolbar.view}>
    <ExplorerToolbar {...toolbar}/>
    <div ref={workspaceRef} className="rockexplorer-view-frame">
      <div className="rockexplorer-map-view" hidden={toolbar.view!=='map'}>{map}</div>
      <div className="rockexplorer-list-view" hidden={toolbar.view!=='list'}>{list}</div>
      {panels}
    </div>
  </div>;
}
