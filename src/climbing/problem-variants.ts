/** A problem list with each variant (a stand start, another finish, an eliminate) right after its main problem, in
 * the list's own order; a variant whose main problem is not in the list keeps its place. One rule for every app. */
export function groupProblemVariants<T extends {id:string;variantOfId?:string|null}>(problems:readonly T[]):{problem:T;variant:boolean}[]{
  const ids=new Set(problems.map(p=>p.id)),variants=new Map<string,T[]>();
  for(const p of problems)if(p.variantOfId&&ids.has(p.variantOfId)&&p.variantOfId!==p.id)
    variants.set(p.variantOfId,[...variants.get(p.variantOfId)??[],p]);
  const placed=new Set([...variants.values()].flat().map(p=>p.id)),result:{problem:T;variant:boolean}[]=[];
  for(const p of problems){if(placed.has(p.id))continue;result.push({problem:p,variant:false});
    for(const v of variants.get(p.id)??[])result.push({problem:v,variant:true});}
  return result;
}
