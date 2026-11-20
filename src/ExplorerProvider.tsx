import {createContext,useContext,type ReactNode} from 'react';
import {portuguese} from './portuguese.js';
export type ExplorerLanguage={t:(key:string,values?:Record<string,string|number>)=>string;locale:string};
const Context=createContext<ExplorerLanguage>({t:key=>key,locale:'en-GB'});
export function ExplorerProvider({children,t,locale='en-GB'}:{children:ReactNode;t:(key:string)=>string;locale?:string|undefined}){
  return <Context.Provider value={{t,locale}}>{children}</Context.Provider>;
}
export const useExplorerLanguage=()=>{
  const value=useContext(Context);
  return {...value,dateLocale:value.locale,language:value.locale.startsWith('pt')?'pt':'en',
    t:(key:string,values?:Record<string,string|number>)=>{
      // The shared UI reads the same in every application (2026-11-20: RockDB said "Fontes", Rockdev "Origens" for the same
      // section): in Portuguese the core's own wording wins; an application's dictionary fills only what the core lacks.
      const shared=value.locale.startsWith('pt')?portuguese[key]:undefined,text=shared??value.t(key);
      return text.replace(/\{([^}]+)\}/gu,(match,name:string)=>values?.[name]===undefined?match:String(values[name]));
    }};
};
