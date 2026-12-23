import {createContext,useContext,type ReactNode} from 'react';
import {portuguese} from './portuguese.js';
export type ExplorerLanguage={kitControls?:boolean;t:(key:string,values?:Record<string,string|number>)=>string;locale:string};
const Context=createContext<ExplorerLanguage>({t:key=>key,locale:'en-GB'});
export function ExplorerProvider({children,t,locale='en-GB',kitControls=false}:{kitControls?:boolean;children:ReactNode;t:(key:string)=>string;locale?:string|undefined}){
  return <Context.Provider value={{t,locale,kitControls}}>{children}</Context.Provider>;
}
/** The shared UI's translation (2026-11-20: RockDB said "Fontes", Rockdev "Origens" for the same section): in Portuguese the
 * core's own wording wins; an application's dictionary fills only what the core lacks; {name} values are filled in. Exported so
 * an application titles things outside the provider (a panel heading) exactly as the shared panel does (2.8.2). */
export function explorerTranslator(locale:string,appT:(key:string)=>string){
  return (key:string,values?:Record<string,string|number>)=>{
    const shared=locale.startsWith('pt')?portuguese[key]:undefined,text=shared??appT(key);
    return text.replace(/\{([^}]+)\}/gu,(match,name:string)=>values?.[name]===undefined?match:String(values[name]));
  };
}
export const useExplorerLanguage=()=>{
  const value=useContext(Context);
  return {...value,dateLocale:value.locale,language:value.locale.startsWith('pt')?'pt':'en',t:explorerTranslator(value.locale,value.t)};
};
