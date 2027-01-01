import {z} from 'zod';
import {canonicalValue} from './canonical-value.js';
import {sha256Hex} from './unverified.js';
import type {ClimbingRecord} from './model.js';

// A signed owner relation. Never part of editable record fields or producer
// claims. A rule identifier alone cannot bind a changed statement or date.
const digest=z.string().regex(/^[a-f0-9]{64}$/u);
const label=z.string().min(1).max(240).refine(s=>s.trim()===s&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s));
const publicUrl=z.string().max(460).refine(s=>{
    if(!/^https:\/\/[a-z0-9.-]+(?:\/[-A-Za-z0-9._~%/!$&'()*+,=:@]*)?(?:\?(?:(?:news|page|post|article|document|entry|notice|item|publication|category|content|doc|record)_)?id=[0-9]{1,18})?$/u.test(s)||
      /%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f)/iu.test(s))return false;
    const host=s.slice(8).split(/[/?]/u)[0]!;
    if(host.length>253||!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u.test(host)||
      /\.(?:internal|local|localhost|home\.arpa|onion|lan)$/u.test(host))return false;
    try{return new URL(s).href===s;}catch{return false;}
  },'Use a canonical public HTTPS notice URL');
const reference=z.object({authority:label,reference:label,observed:z.string().date(),url:publicUrl}).strict();
const binding=reference.extend({
  recordId:z.string().min(1).max(512),ruleId:z.string().min(1).max(512),ruleSha256:digest,evidenceSha256:digest,
  supporting:z.array(reference).min(1).max(7).optional(),
});
function distinctPages(c:z.infer<typeof binding>){
  const urls=[c.url,...(c.supporting??[]).map(r=>r.url)];
  return new Set(urls).size===urls.length;
}
const publicReference=binding.refine(distinctPages,'Duplicate notice URL');
export const NoticeCitationSchema=binding.extend({recordId:z.string().uuid()}).refine(distinctPages,'Duplicate notice URL');
export type NoticeCitation=z.infer<typeof NoticeCitationSchema>;
// Old or partially refreshed saves can carry different revisions of the
// same named rule. Verify the complete statement before showing its link.
export function matchesNoticeCitation(c:NoticeCitation,recordId:string,rule:{id?:string}){
  return c?.recordId===recordId&&c.ruleId===rule.id&&publicReference.safeParse(c).success&&
    sha256Hex(canonicalValue(rule))===c.ruleSha256;
}
export function activeNoticeCitations(record:ClimbingRecord,stored:NoticeCitation[]=[]){
  return stored.filter(c=>record.information?.accessRules?.some(rule=>matchesNoticeCitation(c,record.id,rule)));
}

// A legacy record can carry several subjects, or lack the rule's source.
// Neither the first reference nor a similarly named edition resolves it.
export function noticeCatalogue(sourceId:string|undefined,
  sources:readonly {sourceId:string;guide?:string|null|undefined;title?:string|null|undefined}[]=[]){
  if(!sourceId)return;
  const labels=sources.filter(s=>s.sourceId===sourceId).map(s=>s.guide??s.title);
  const first=labels[0];
  return first&&labels.every(label=>label===first)?first:undefined;
}

// The factual port serializes an ordered observation list in a fixed wire
// format. Decode only that entire value on a bound factual advisory. Never
// linkify free text, infer an issuer or treat catalogue-only URLs as notices.
export type ObservationLink={url:string;observed:string};
function observationList(value:string|undefined){
  if(typeof value!=='string'||value.length>500)return;
  const [prefix,...pairs]=value.split(' · ');
  if(prefix!=='Rockingest observations'||!pairs.length||pairs.length>8)return;
  const links:ObservationLink[]=[];
  for(const pair of pairs){
    const [observed,url,...rest]=pair.split(' ');
    if(!observed||!url||rest.length||!z.string().date().safeParse(observed).success||
        url.includes('?')||!publicUrl.safeParse(url).success||links.some(l=>l.url===url))return;
    links.push({observed,url});
  }
  return links;
}

export function advisoryLinks(owner:string,rule:{
  id?:string;kind?:string;mandatory?:boolean;evidenceIds?:string[];reason?:string;sourceId?:string
},guide:string|undefined){
  const [assessment,original,...extra]=rule.evidenceIds??[];
  if(rule.kind!=='SITE_PRACTICE'||rule.mandatory!==false||!rule.sourceId||extra.length||
    !original||!digest.safeParse(original).success||rule.id!=='rockingest:advisory:'+original||
    assessment!==sha256Hex(canonicalValue([original,owner])))return;
  const catalogue=observationList(guide);
  const links=rule.reason===undefined?catalogue:observationList(rule.reason);
  if(!catalogue||!links||!links.every(l=>catalogue.some(c=>c.url===l.url)))return;
  const additional=catalogue.filter(c=>!links.some(l=>l.url===c.url&&l.observed===c.observed));
  return {links,additional,total:catalogue.length};
}
