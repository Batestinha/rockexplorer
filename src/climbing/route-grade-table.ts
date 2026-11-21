/** Published numerical comparisons, not measurements or an interpolation formula.
 * Source: Mandelli/Angriman, Scales of Difficulty in Climbing, table 1d, p. 11
 * (the UIAA-hosted worldwide comparison, attributed there to Wikipedia).
 * A repeated source grade deliberately produces a French range. Empty cells
 * remain unsupported. Table changes require a new version and regression review.
 */
export const ROUTE_GRADE_TABLE_VERSION='uiaa-scales-table-1d.v1';
export const ROUTE_GRADE_TABLE_SOURCE='https://www.theuiaa.org/documents/sport/THE-SCALES-OF-DIFFICULTY-IN-CLIMBING_p1b.pdf';
export const ROUTE_GRADE_SYSTEMS=['FRENCH','YDS','UIAA','BRITISH_TECH','BRITISH_ADJECTIVAL','EWBANK','SAXON','FINNISH','NORWEGIAN','BRAZILIAN'] as const;
export type RouteGradeSystem=typeof ROUTE_GRADE_SYSTEMS[number];
/** How a source's grading system is named (11-21: a route printed "Grau da fonte: FRENCH V+", the system's key). Proper names
 * (YDS, UIAA, Ewbank) are their own label; anything unknown is shown as given. */
export const ROUTE_GRADE_SYSTEM_LABELS:Record<RouteGradeSystem,string>={FRENCH:'French',YDS:'YDS',UIAA:'UIAA',BRITISH_TECH:'British technical',
  BRITISH_ADJECTIVAL:'British adjectival',EWBANK:'Ewbank',SAXON:'Saxon',FINNISH:'Finnish',NORWEGIAN:'Norwegian',BRAZILIAN:'Brazilian'};
export function routeGradeSystemLabel(system:string):string{return (ROUTE_GRADE_SYSTEM_LABELS as Record<string,string>)[system]??system;}
/** A stated grade as the panel prints it: the system's name and the printed value, or only the value when the source states
 * no system (UNSPECIFIED, as the explorer's grade label already does). */
export function statedGradeText(grade:{system:string;value:string},t:(key:string)=>string=key=>key):string{
  const system=grade.system.trim();
  return !system||system==='UNSPECIFIED'?grade.value:`${t(routeGradeSystemLabel(system))} ${grade.value}`;
}
// French | YDS | UIAA | Saxon | Ewbank | Finnish | Norwegian | Brazilian
const rows=[
  '1|5.2|I|I||||Isup',
  '2|5.3|II|II|11|||II',
  '3|5.4|III|III|12||3|IIsup',
  '4a|5.5|IV|IV|12||4|III',
  '4b|5.6|IV+|V|13|5-|5-|IIIsup',
  '4c|5.7|V|VI|14|5|5|IV',
  '5a|5.8|V+|VI|15|5|5|IV',
  '5b|5.9|VI-|VIIa|16|5+|5+|IVsup',
  '5c|5.9|VI|VIIb|17|5+|6-|V',
  '6a|5.10a|VI+|VIIc|18|6-|6-/6|VI',
  '6a+|5.10b|VII-|VIIc|19|6-|6|VI/VI+',
  '6b|5.10c|VII|VIIIa|20|6|6+|VIsup/VI+',
  '6b+|5.10d|VII+|VIIIb|21|6|7-|VIsup',
  '6c|5.11a|VII+|VIIIc|22|6+|7|7a',
  '6c/6c+|5.11b|VIII-|VIIIc|23|6+|7|7b',
  '6c+|5.11c|VIII-|IXa|24|7-|7+|7c',
  '7a|5.11d|VIII|IXb|24|7-|7+|7c',
  '7a+|5.12a|VIII+|IXc|25|7+|7+/8-|8a',
  '7b|5.12b|IX-|IXc|26|8-|8-|8b',
  '7b+|5.12c|IX-|Xa|27|8|8|8c',
  '7c|5.12d|IX|Xb|28|8+|8/8+|9a',
  '7c+|5.13a|IX+|Xc|29|9-|8+|9b',
  '8a|5.13b|X-|Xc|29|9|9-|9c',
  '8a+|5.13c|X-||30|9+|9-/9|10a',
  '8b|5.13d|X||31|10-|9|10b',
  '8b+|5.14a|X+||32|10|9/9+|10c',
  '8c|5.14b|XI-||33|10+|9+|11a',
  '8c+|5.14c|XI-||34|11-|10-|11b',
  '9a|5.14d|XI||35|11|10|11c',
  '9a+|5.15a|XI+||||10+|12a',
  '9b|5.15b|XI+|||||12b',
] as const;
const columns=['YDS','UIAA','SAXON','EWBANK','FINNISH','NORWEGIAN','BRAZILIAN'] as const;
export const ROUTE_GRADE_COMPARISONS:Readonly<Record<Exclude<RouteGradeSystem,'FRENCH'>,Readonly<Record<string,readonly string[]>>>>=(()=>{
  const result=Object.fromEntries(ROUTE_GRADE_SYSTEMS.filter(s=>s!=='FRENCH').map(s=>[s,{}])) as Record<Exclude<RouteGradeSystem,'FRENCH'>,Record<string,string[]>>;
  for(const row of rows){const [french,...cells]=row.split('|');
    columns.forEach((system,index)=>{for(const source of (cells[index]??'').split('/').filter(Boolean)){
      const key=source.toUpperCase();result[system][key]=[...new Set([...result[system][key]??[],...french!.split('/')])];
    }});
  }
  // The printed British columns span rows. Keep the full interval, including
  // adjectival grades; a comparison does not erase their seriousness meaning.
  Object.assign(result.BRITISH_TECH,{'4A':['4a','4b'],'4B':['4c'],'4C':['5a'],'5A':['5b','6a'],
    '5B':['6a+'],'5C':['6b','6c'],'6A':['6c','7a'],'6B':['7a+','7c'],'6C':['7c+','8b'],
    '7A':['8b+'],'7B':['8c','9a']});
  Object.assign(result.BRITISH_ADJECTIVAL,{VD:['4a'],S:['4b'],HS:['4c'],VS:['5a'],HVS:['5b'],
    E1:['5c','6a'],E2:['6a+'],E3:['6b','6c'],E4:['6c','7a'],E5:['7a+'],E6:['7b','7c'],
    E7:['7c+','8a'],E8:['8a+'],E9:['8b'],E10:['8b+'],E11:['8c'],E12:['8c+']});
  return result;
})();
