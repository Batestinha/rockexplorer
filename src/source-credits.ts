export type SourceCredit={label:string;url?:string};
export type SourceCreditItem={source?:string|undefined;provenance:Record<string,unknown>};

const text=(value:unknown)=>typeof value==='string'?value.trim():'';
function document(value:unknown):SourceCredit|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const source=value as Record<string,unknown>;
  const label=[...new Set([source.guide,source.title,source.edition].map(text).filter(Boolean))].join(' · ');
  if(!label)return null;
  const url=text(source.url);
  return {label,...(/^https?:\/\//iu.test(url)?{url}:{})};
}

/** Credit the actual documents and human authoring, independently of the
 * software that transported an import or maintains its canonical record. */
export function sourceCredits(item:SourceCreditItem,t:(label:string)=>string=label=>label):SourceCredit[]{
  const sources=Array.isArray(item.provenance.sources)?item.provenance.sources:[];
  const documents=Array.isArray(item.provenance.documents)?item.provenance.documents:[];
  const credits=[...new Map([...sources,...documents].flatMap(value=>{
    const credit=document(value);return credit?[[JSON.stringify([credit.label,credit.url]),credit] as const]:[];
  })).values()];
  const imported=sources.length>0||documents.length>0||item.source==='CLIMBING_INGEST';
  if(imported&&!credits.length)credits.push({label:t('Source document')});
  if(item.provenance.createdByHuman===true||item.provenance.humanEdited===true||
    (!imported&&item.source==='ROCKDEV'&&item.provenance.owner!=='ROCKEXPLORER'))
    credits.push({label:'RockDev'});
  return credits;
}
