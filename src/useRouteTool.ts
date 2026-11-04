import {useCallback,useEffect,useRef,useState} from 'react';
import {useExplorerLanguage} from './ExplorerProvider.js';
import type {useExplorerNavigation} from './map/use-explorer-navigation.js';
import type {RoutePickTarget} from './NavigationPanel.js';
type Coordinate=[number,number];
type Navigation=ReturnType<typeof useExplorerNavigation>;
export type RouteToolAction={label:string;run:()=>void;disabled?:boolean;reason?:string};
/** The two map context menu entries that start a route at a coordinate. */
export function routeToolActions(coordinate:Coordinate,available:boolean,t:(key:string)=>string,routeFrom:(c:Coordinate)=>void,routeTo:(c:Coordinate)=>void):RouteToolAction[]{
  return [
    {label:t('Route from here'),disabled:!available,reason:t('Navigation is unavailable'),run:()=>routeFrom(coordinate)},
    {label:t('Route to here'),disabled:!available,reason:t('Navigation is unavailable'),run:()=>routeTo(coordinate)},
  ];
}
/** The route tool: the planner's open state, choosing an endpoint on the map, and
 * the entry points from the toolbar, context menu, search results and place
 * details. Applications keep their other tools and ask the route tool to give
 * way or to consume a map tap; only active guidance stays open beside a tool. */
export function useRouteTool(navigation:Navigation,{available=true,active=true}:{available?:boolean;active?:boolean}={}){
  const {t}=useExplorerLanguage();
  const [open,setOpenState]=useState(false),[picking,setPicking]=useState<RoutePickTarget>();
  const latest=useRef(navigation);latest.current=navigation;
  const guiding=navigation.state.phase==='NAVIGATING',navigating=guiding||navigation.state.phase==='ARRIVED';
  const setOpen=useCallback((value:boolean)=>{setOpenState(value);if(!value)setPicking(undefined);},[]);
  const routeFrom=useCallback((coordinate:Coordinate)=>{latest.current.setOrigin(coordinate);setOpenState(true);},[]);
  const routeTo=useCallback((coordinate:Coordinate)=>{latest.current.setDestination(coordinate);setOpenState(true);},[]);
  useEffect(()=>{if(!active){setPicking(undefined);if(latest.current.state.phase!=='NAVIGATING')setOpenState(false);}},[active]);
  useEffect(()=>{if(!available)setOpen(false);},[available,setOpen]);
  useEffect(()=>{
    if(!picking)return;
    const cancel=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setPicking(undefined);}};
    window.addEventListener('keydown',cancel,true);return()=>window.removeEventListener('keydown',cancel,true);
  },[picking]);
  return {
    open,setOpen,picking,pick:setPicking,available,
    toggle:()=>setOpen(!open),
    /** Another tool takes the planner's place; guidance in progress keeps its panel. */
    giveWay:()=>{if(!guiding)setOpen(false);},
    routeFrom,routeTo,
    /** True when the tap set an endpoint, so the application's own map handling stops. */
    consumeMapPoint:(point:Coordinate)=>{
      if(!picking)return false;
      (picking==='origin'?latest.current.setOrigin:latest.current.setDestination)(point);setPicking(undefined);return true;
    },
    contextActions:(coordinate:Coordinate)=>routeToolActions(coordinate,available,t,routeFrom,routeTo),
    cursor:picking?'crosshair':'',
    toolbarActive:open?['route' as const]:[],
    /** Spread into NavigationPanel. */
    panel:{navigation,open,onOpenChange:setOpen,picking,onPick:setPicking},
    /** Guidance or arrival is showing: mount NavigationView and let phones hide the chrome around it. */
    navigating,immersive:navigating,
    /** Spread into NavigationView. */
    view:{navigation,immersive:navigating},
  };
}
