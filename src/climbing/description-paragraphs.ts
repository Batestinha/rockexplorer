/**
 * Labelled description paragraphs (e7 for the user, 2026-11-22). Rockingest delivers a record's description as
 * paragraphs separated by a blank line; a labelled paragraph starts with exactly "Label: ", and the paragraph before
 * the first label is the record's own description. Readers show each label as a translated heading; the wire text is
 * never rewritten (climb_retraction parses the "Hazards: " paragraphs).
 */
export const DESCRIPTION_LABELS=['Access','Hazards','History','Approach','Restrictions','Description','Notes'] as const;
export type DescriptionLabel=(typeof DESCRIPTION_LABELS)[number];
export type DescriptionGroup={label:DescriptionLabel|null;paragraphs:string[]};
const labelled=new RegExp(`^(${DESCRIPTION_LABELS.join('|')}): (.*)$`,'su');

/** The paragraphs in order, consecutive ones with the same label (or none) under one group. An unknown "Xyz: " prefix
 * is ordinary text, and so is a label without the single space after its colon. */
export function descriptionGroups(text:string):DescriptionGroup[]{
  const groups:DescriptionGroup[]=[];
  for(const raw of text.replace(/\r\n?/gu,'\n').split(/\n[ \t]*\n/u)){
    const paragraph=raw.replace(/^\n+|\n+$/gu,'');if(!paragraph.trim())continue;
    const match=labelled.exec(paragraph),label=match?match[1] as DescriptionLabel:null,body=match?match[2]!:paragraph;
    if(match&&!body.trim())continue;
    const last=groups.at(-1);
    if(last&&last.label===label)last.paragraphs.push(body);else groups.push({label,paragraphs:[body]});
  }
  return groups;
}
/** Whether the text has any labelled paragraph: an unlabelled text keeps its exact layout. */
export function hasDescriptionLabels(text:string){return descriptionGroups(text).some(group=>group.label!==null);}
