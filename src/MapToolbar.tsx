import { Button, Tooltip } from "@topomare/ui";
import type {ReactNode} from 'react';

import {Info,Navigation,Ruler} from 'lucide-react';
import {useExplorerLanguage} from './ExplorerProvider.js';
export type MapToolKey='route'|'measure'|'inspect';
export function MapToolbar({active,routeAvailable,onTool,extension}:{active:readonly MapToolKey[];routeAvailable:boolean;onTool:(tool:MapToolKey)=>void;extension?:ReactNode}){
  const {t}=useExplorerLanguage();
  const hover=typeof window!=='undefined'&&window.matchMedia?.('(hover: hover) and (pointer: fine)').matches===true;
  const tools=[...(routeAvailable?[{key:'route' as const,label:'Route planner',Icon:Navigation}]:[]),
    {key:'measure' as const,label:'Measure distance',Icon:Ruler},{key:'inspect' as const,label:'Inspect a point',Icon:Info}];
  return <div className="map-toolbar rockexplorer-tool-buttons" role="toolbar" aria-label={t('Map tools')}>
    {tools.map(({key,label,Icon})=>{const button=<Button key={key} aria-label={t(label)} aria-pressed={active.includes(key)} variant={active.includes(key)?'primary':'default'} icon={<Icon size={18} aria-hidden="true"/>} onClick={()=>onTool(key)} />;
      return hover?<Tooltip key={key} title={t(label)} placement="left">{button}</Tooltip>:button;})}{extension}
  </div>;
}
