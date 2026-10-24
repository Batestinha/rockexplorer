export type ProblemReference={id:string;name:string;number?:number|undefined;photoLabel?:string|undefined};
export type ProblemMention={id:string;start:number;end:number};
const token=/\[\[problem:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]\]/giu;
export const problemReferenceToken=(id:string)=>`[[problem:${id}]]`;
export function displayProblemReferences(value:string,references:readonly ProblemReference[],unavailable='Unavailable problem'){
  const byId=new Map(references.map(reference=>[reference.id.toLowerCase(),reference]));
  let text='',position=0;const mentions:ProblemMention[]=[];
  for(const match of value.matchAll(token)){
    text+=value.slice(position,match.index);const id=match[1]!.toLowerCase(),start=text.length;
    text+='@'+(byId.get(id)?.name||unavailable);mentions.push({id,start,end:text.length});position=match.index!+match[0].length;
  }
  return {text:text+value.slice(position),mentions};
}
export function serializeProblemReferences(text:string,mentions:readonly ProblemMention[]):string{
  let result='',position=0;
  for(const mention of [...mentions].sort((a,b)=>a.start-b.start)){
    result+=text.slice(position,mention.start)+problemReferenceToken(mention.id);position=mention.end;
  }
  return result+text.slice(position);
}
/** Preserve stable references outside the edited range; editing a mention's
 * visible text deliberately turns that mention back into ordinary prose. */
export function editProblemReferenceText(before:string,after:string,mentions:readonly ProblemMention[]):ProblemMention[]{
  let start=0,endBefore=before.length,endAfter=after.length;
  while(start<endBefore&&start<endAfter&&before[start]===after[start])start++;
  while(endBefore>start&&endAfter>start&&before[endBefore-1]===after[endAfter-1]){endBefore--;endAfter--;}
  const delta=endAfter-endBefore;
  return mentions.flatMap(mention=>mention.end<=start?[mention]:mention.start>=endBefore?
    [{...mention,start:mention.start+delta,end:mention.end+delta}]:[]);
}
