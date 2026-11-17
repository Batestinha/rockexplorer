import {z} from 'zod';
import {ROUTE_GRADE_COMPARISONS,ROUTE_GRADE_SYSTEMS,ROUTE_GRADE_TABLE_VERSION,type RouteGradeSystem} from './route-grade-table.js';
export {ROUTE_GRADE_SYSTEMS,ROUTE_GRADE_TABLE_VERSION,ROUTE_GRADE_TABLE_SOURCE} from './route-grade-table.js';

export const FRENCH_ROUTE_GRADES=['1','2','3','3+','4a','4b','4c',...['5','6','7','8','9'].flatMap(n=>['a','a+','b','b+','c','c+'].map(l=>n+l))] as const;
export const StatedGradeSchema=z.object({system:z.string().trim().min(1).max(100),value:z.string().trim().min(1).max(100)}).strict();
export type StatedGrade=z.infer<typeof StatedGradeSchema>;
export const RouteGradeConversionSchema=z.object({
  source:StatedGradeSchema,status:z.enum(['NATIVE','CONVERTED','UNRESOLVED']),
  french:z.object({lower:z.string(),upper:z.string(),value:z.string()}).strict().nullable(),
  tableVersion:z.string().nullable(),qualifiers:z.array(z.string()).max(10),
}).strict();
export type RouteGradeConversion=z.infer<typeof RouteGradeConversionSchema>;
const aliases:Record<string,RouteGradeSystem>={FR:'FRENCH',FRENCH_SPORT:'FRENCH',SPORT_FRENCH:'FRENCH',FRENCH_ROUTE:'FRENCH',
  USA:'YDS',US:'YDS',YOSEMITE:'YDS',UK:'BRITISH_TECH',BRITISH:'BRITISH_TECH',UK_TECH:'BRITISH_TECH',
  UK_ADJECTIVAL:'BRITISH_ADJECTIVAL',AUSTRALIAN:'EWBANK',AUSTRALIA:'EWBANK',NZ:'EWBANK',
  DRESDEN:'SAXON',SAXONY:'SAXON',FINLAND:'FINNISH',NORWAY:'NORWEGIAN',BRAZIL:'BRAZILIAN'};
export function routeGradeSystem(system:string):RouteGradeSystem|null{
  const s=system.trim().toUpperCase().replace(/[\s-]+/gu,'_');
  return ROUTE_GRADE_SYSTEMS.includes(s as RouteGradeSystem)?s as RouteGradeSystem:aliases[s]??null;
}
export function frenchRouteRank(value:string):number|undefined{
  const first=value.trim().split(/[\/–]/u)[0]?.toLowerCase();
  const index=(FRENCH_ROUTE_GRADES as readonly string[]).indexOf(first??'');return index<0?undefined:index;
}
/** French grades below 6 written without letters, as older French and Iberian guides write them, in
 * arabic ("5+") or Roman numerals ("V+", "IVº"): each covers the lettered grades the old whole grade
 * spanned. Read only when the stated system is French (a reviewer stated Cabo da Roca's Roman numerals
 * are French, 2026-11-12); Roman numerals alone never establish a scale. */
const WHOLE_FRENCH:Record<string,readonly string[]>={'1':['1'],'2':['2'],'3':['3'],'3+':['3+'],'4':['4a','4b'],'4+':['4c'],'5':['5a','5b'],'5+':['5c']};
const ROMAN:Record<string,string>={I:'1',II:'2',III:'3',IV:'4',V:'5'};
export function wholeFrenchGrade(value:string):readonly string[]|undefined{
  const match=/^(I{1,3}|IV|V|[1-5])(\+?)º?$/u.exec(value.trim().toUpperCase());
  if(!match)return undefined;
  return WHOLE_FRENCH[(ROMAN[match[1]!]??match[1]!)+match[2]!];
}
function expandRange(value:string):string[]{
  const parts=value.split('/');
  if(parts.length===2&&/^[a-c]\+?$/iu.test(parts[1]!))parts[1]=parts[0]!.replace(/[a-c]\+?$/iu,parts[1]!);
  if(parts.length===2&&parts[1]==='+')parts[1]=parts[0]+'+';
  return parts;
}
function frenchRange(values:readonly string[]){
  const grades=values.flatMap(expandRange).map(v=>v.toLowerCase());
  if(!grades.length||grades.some(v=>frenchRouteRank(v)===undefined))return null;
  grades.sort((a,b)=>frenchRouteRank(a)!-frenchRouteRank(b)!);
  const lower=grades[0]!,upper=grades.at(-1)!;return {lower,upper,value:lower===upper?lower:lower+'/'+upper};
}
/** Conversion always starts from the stated grade. Never convert a converted
 * French value again, infer a scale from case alone, or invent missing rows. */
export function convertRouteGrade(raw:StatedGrade):RouteGradeConversion{
  const source=StatedGradeSchema.parse(raw),system=routeGradeSystem(source.system);
  const unresolved=(qualifiers:string[]=[]):RouteGradeConversion=>({source,status:'UNRESOLVED',french:null,tableVersion:null,qualifiers});
  if(!system)return unresolved();
  let value=source.value.trim(),qualifiers:string[]=[];
  const protection=/\s+(PG(?:13)?|R|X|R\/X)$/iu.exec(value);
  if(protection){qualifiers.push(protection[1]!);value=value.slice(0,protection.index).trim();}
  if(system==='BRITISH_TECH'){
    const british=/^(M|D|VD|HVD|S|HS|VS|HVS|E\d{1,2})\s+([3-7][abc])$/iu.exec(value);
    if(british){qualifiers.push(british[1]!);value=british[2]!;}
  }
  // Adjectival grades combine difficulty, sustainedness and protection.
  // They cannot independently establish a technical French grade.
  if(system==='BRITISH_ADJECTIVAL')return unresolved([...qualifiers,value]);
  if(system==='FRENCH'){
    const whole=value.split('/').map(part=>wholeFrenchGrade(part));
    const french=whole.length<=2&&whole.every(Boolean)?frenchRange(whole.flatMap(grades=>[...grades!])):frenchRange(expandRange(value));
    return french?{source,status:'NATIVE',french,tableVersion:null,qualifiers}:unresolved(qualifiers);
  }
  const key=value.toUpperCase().replace(/[−–]/gu,'-').replace(/SUP\.?/gu,'SUP');
  const table=ROUTE_GRADE_COMPARISONS[system];
  const parts=table[key]?[key]:expandRange(key);
  if(parts.length>2||parts.some(p=>!table[p]))return unresolved(qualifiers);
  const french=frenchRange(parts.flatMap(p=>table[p]!));
  return french?{source,status:'CONVERTED',french,tableVersion:ROUTE_GRADE_TABLE_VERSION,qualifiers}:unresolved(qualifiers);
}
