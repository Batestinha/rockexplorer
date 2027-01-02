import {useEffect,useMemo,useState} from 'react';
import {prepareGroupBorders,shownGroupBorders,type GroupBorderIndex,type ShownGroupBorder} from './group-borders.js';

type Shown=Parameters<typeof shownGroupBorders>[0];
/** The borders to draw for the groups on show, without ever holding the map still for them: those whose shape is
 * worked out come at once, the others follow as prepareGroupBorders completes them. A chosen group's markers open
 * first and its tint arrives a moment later (group-borders.ts, prepareGroupBorders, for why). */
export function useShownGroupBorders(shown:Shown,index:GroupBorderIndex|undefined,chosen:boolean):readonly ShownGroupBorder[]{
  const [worked,setWorked]=useState(0);
  useEffect(()=>index?prepareGroupBorders(index,shown.map(entry=>entry.place.placeId),()=>setWorked(count=>count+1)):undefined,[shown,index]);
  return useMemo(()=>index?shownGroupBorders(shown,index,chosen,true):[],[shown,index,chosen,worked]);
}
