import {useEffect,useMemo,useSyncExternalStore} from 'react';
import {GeographicSearchSession,type GeographicSearchInput,type GeographicSearchSource} from './geographic-search.js';
export type {GeographicSearchInput,GeographicSearchQuery,GeographicSearchSource,GeographicSearchState,GeographicProximity} from './geographic-search.js';
/** Geographic search for a workspace search box. The application supplies its
 * authenticated search and its downloaded regions; debounce, cancellation,
 * coordinate queries, paging, offline fallback and retry are shared. */
export function useGeographicSearch(source:GeographicSearchSource,input:GeographicSearchInput){
  const session=useMemo(()=>new GeographicSearchSession(source),[source]);
  useEffect(()=>()=>session.dispose(),[session]);
  const {q,offline,refresh,limit,proximity}=input;
  useEffect(()=>{session.update({q,offline,refresh,limit,proximity});},[session,q,offline,refresh,limit,proximity?.longitude,proximity?.latitude]);
  const state=useSyncExternalStore(session.subscribe,session.getSnapshot,session.getSnapshot);
  return {...state,next:session.next,previous:session.previous,retry:session.retry};
}
