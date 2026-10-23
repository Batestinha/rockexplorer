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
      const translated=value.t(key),text=translated===key&&value.locale.startsWith('pt')?portuguese[key]??key:translated;
      return text.replace(/\{([^}]+)\}/gu,(match,name:string)=>values?.[name]===undefined?match:String(values[name]));
    }};
};
