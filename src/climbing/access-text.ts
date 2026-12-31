/** What a place's text says about reaching it, and about who may climb there. Guides deliver both as "Access: …" paragraphs
 * inside the description, where a nesting closure reads like one more line about the walk. The words are always the source's
 * own: this only decides where they are shown. A paragraph is a notice when it speaks of a restriction, a ban, nesting birds
 * or a maximum number of climbers. Tides and difficult ground stay with the directions. */
const LABEL=/^access(?:es)?\s*:\s*/iu;
const NOTICE=/restri[cçt]|nidifica|nesting|proibi|interdi|prohibit|forbidden|not allowed|não é permitid|climbing ban|(?:máximo|maximum|no more than)(?: de| of)? \d+ (?:escalador|climber|pessoa|people)/iu;

export type AccessText={/** The description without its access paragraphs. */description:string;/** Directions, in their written order. */notes:string[];
  /** Restrictions, in their written order. */notices:string[]};
export function accessText(description:string|null|undefined):AccessText{
  const rest:string[]=[],notes:string[]=[],notices:string[]=[];
  for(const paragraph of (description??'').split(/\n\s*\n/u)){
    const trimmed=paragraph.trim();if(!trimmed)continue;
    if(!LABEL.test(trimmed)){rest.push(paragraph.trimEnd());continue;}
    const text=trimmed.replace(LABEL,'');if(text)(NOTICE.test(text)?notices:notes).push(text);
  }
  return {description:rest.join('\n\n'),notes,notices};
}

/** Only explicitly separate, non-access fields can stand outside a held
 * description. Unlabelled prose can continue an earlier paragraph. Preserve
 * the complete original, including labels and line breaks, for disclosure. */
export function separateDescription(text:string){
  return text.split(/\r?\n[ \t]*\r?\n/u)
    .filter(p=>/^(?:Description|History|Hazards): \S/u.test(p)).join('\n\n');
}

type PassageRule={kind?:string;id?:string;sourceId?:string|undefined;evidenceIds?:string[]|undefined}
const prefix='rockingest:passages:v1:'

/** This is an area decision on one exact published description. Equal owner
 * and target IDs select only the area itself, never a subtree.
 * Neither advisory prose nor the order of car parks defines its scope. */
export function passageTarget(rule:PassageRule,area:string){
  if(rule.kind!=='SITE_PRACTICE'||!rule.sourceId||rule.evidenceIds?.length!==2||
    !rule.evidenceIds.every(v=>/^[0-9a-f]{64}$/u.test(v))||!rule.id?.startsWith(prefix+area+':'))return
  return rule.id.split(':')[4]
}

export function projectPassages(area:string,target:string,description:string,rules:PassageRule[],
  digest:(source:string)=>string){
  const matches=rules.filter(r=>passageTarget(r,area)===target)
  const [first]=matches
  if(!first)return
  // An unrelated revision does not change a selector. A changed description
  // cannot safely be re-indexed until reviewed, even if its length matches.
  const scope=target===area?{area}:{sector:target}
  const stale={...scope,conflict:true,current:''}
  if(matches.some(r=>r.id!==first.id||r.sourceId!==first.sourceId||
    r.evidenceIds?.some((v,i)=>v!==first.evidenceIds?.[i])))return stale
  const fields=first.id!.split(':')
  if(fields.length!==8||!/^\d+$/u.test(fields[5]!)||fields[6]!==digest(description)||
    !/^\d+(,\d+)*$/u.test(fields[7]!))return stale
  const indices=fields[7]!.split(',').map(Number)
  const parts=description.split(/\r?\n[ \t\r\n]*\n/u)
  if(indices.some((n,i)=>n>=parts.length||i>0&&n<=indices[i-1]!))return stale
  const hidden=new Set(indices)
  return {...scope,conflict:false,current:parts.filter((_,i)=>!hidden.has(i)).join('\n\n')}
}
