import {createContext,useContext,type ReactNode} from 'react';
export type ExplorerLanguage={t:(key:string)=>string;locale:string};
const Context=createContext<ExplorerLanguage>({t:key=>key,locale:'en-GB'});
export function ExplorerProvider({children,t,locale='en-GB'}:{children:ReactNode;t:(key:string)=>string;locale?:string|undefined}){
  return <Context.Provider value={{t,locale}}>{children}</Context.Provider>;
}
export const useExplorerLanguage=()=>useContext(Context);
