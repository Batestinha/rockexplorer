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
