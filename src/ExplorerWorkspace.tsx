import {useLayoutEffect,useRef,type ReactNode,type Ref} from 'react';
import {ExplorerToolbar,type ExplorerToolbarProps} from './ExplorerToolbar.js';
export type ExplorerWorkspaceProps=ExplorerToolbarProps&{
  map:ReactNode;list:ReactNode;panels?:ReactNode;className?:string;workspaceRef?:Ref<HTMLDivElement>;
  /** Turn-by-turn guidance is showing: phones hide the toolbar, map controls and panels around it. */navigating?:boolean|undefined;
};
/** The common browse surface. Both views stay mounted to preserve camera and list position. */
export function ExplorerWorkspace({map,list,panels,className='',workspaceRef,navigating=false,...toolbar}:ExplorerWorkspaceProps){
  const root=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const element=root.current,bar=element?.querySelector('[data-explorer-toolbar]');if(!element||!bar)return;
    const header=document.getElementById('app-shell-mobile-navigation')?.closest('header');
    const compact=window.matchMedia('(max-width:800px), (max-width:1000px) and (max-height:500px)');
    const resize=()=>{
      const top=element.getBoundingClientRect().top;
      const headerBottom=compact.matches&&header?Math.max(0,header.getBoundingClientRect().bottom-top):0;
      element.style.setProperty('--explorer-header-bottom',`${headerBottom}px`);
      const toolbar=bar.getBoundingClientRect();
      element.style.setProperty('--explorer-top',`${Math.max(headerBottom,toolbar.height?toolbar.bottom-top:0)+12}px`);
      element.style.setProperty('--rd-map-height',`${element.clientHeight}px`);
      element.style.setProperty('--workspace-map-top',`${Math.round(element.getBoundingClientRect().top+window.scrollY)}px`);
    };
    resize();const observer=new ResizeObserver(resize);observer.observe(bar);observer.observe(element);if(header)observer.observe(header);
    window.addEventListener('resize',resize);
    return()=>{observer.disconnect();window.removeEventListener('resize',resize);};
  },[]);
  return <div ref={root} className={`rockexplorer-workspace ${className}`} data-explorer-view={toolbar.view} data-navigating={navigating?'true':undefined}>
    <ExplorerToolbar {...toolbar}/>
    <div ref={workspaceRef} className="rockexplorer-view-frame">
      <div className="rockexplorer-map-view" hidden={toolbar.view!=='map'}>{map}</div>
      <div className="rockexplorer-list-view" hidden={toolbar.view!=='list'}>{list}</div>
      {panels}
    </div>
  </div>;
}
