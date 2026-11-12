import {useEffect,useMemo,useState} from 'react';
import {locateAdministrativeAreas,type AdministrativeAssignment} from './administrative-areas.js';

type Point=[number,number];
type Located={placeId:string;location?:{coordinates:[number,number]}|null|undefined;labelPoint?:{coordinates:[number,number]}|null|undefined;
  administrative?:AdministrativeAssignment|undefined};
/** The places with their country and region attached once the areas have loaded; until then the places as given.
 * Apply it once where an app hands its places to the map, so every renderer collapses the same way. */
export function useAdministrativePlaces<T extends Located>(places:readonly T[],language='en'):readonly (T&{administrative?:AdministrativeAssignment|undefined})[]{
  const points=useMemo(()=>new Map(places.flatMap(place=>{const point=(place.location??place.labelPoint)?.coordinates;
    return point?[[place.placeId,[point[0],point[1]] as Point] as const]:[];})),[places]);
  const signature=useMemo(()=>[...points].map(([id,p])=>`${id}@${p[0].toFixed(4)},${p[1].toFixed(4)}`).sort().join('|')+'#'+language,[points,language]);
  const [assignments,setAssignments]=useState<{signature:string;value:Map<string,AdministrativeAssignment>}>();
  useEffect(()=>{let active=true;
    void locateAdministrativeAreas(points,language).then(value=>{if(active)setAssignments({signature,value});}).catch(()=>{});
    return()=>{active=false;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[signature]);
  return useMemo(()=>{
    const value=assignments?.value;if(!value)return places;
    return places.map(place=>{const administrative=value.get(place.placeId);return administrative?{...place,administrative}:place;});
  },[places,assignments]);
}

