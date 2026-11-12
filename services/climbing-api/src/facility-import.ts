import type {Pool} from 'pg';
import {FacilityImportSchema,facilityAliases,planFacilityImport} from '../../../dist/climbing/facility-import.js';
import {RecordStateSchema,type RecordState} from '../../../dist/climbing/record-state.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** Owner-only maintenance entry point, with a preview, source revisions and
 * deterministic mutation receipts. Ordinary browser writes still use grants. */
export async function importFacilities(pool:Pool,mode:'preview'|'apply',raw:unknown){
 const manifest=FacilityImportSchema.parse(raw),ids=manifest.entries.map(e=>e.record.id),links=manifest.entries.flatMap(e=>facilityAliases(e.record));
 const existing=new Map<string,RecordState>((await pool.query('SELECT id,state FROM climbing.records WHERE id=ANY($1::text[])',[ids])).rows.map(row=>[row.id,RecordStateSchema.parse(row.state)]));
 const aliases=new Map<string,string>((await pool.query('SELECT alias,record_id FROM climbing.aliases WHERE alias=ANY($1::text[])',[[...ids,...links]])).rows.map(row=>[row.alias,row.record_id]));
 const plan=planFacilityImport(manifest,existing,aliases),sha256=canonicalHash(manifest),store=new ClimbingStore(pool);
 const actor={id:'service:rockexplorer:reviewed-facilities',decisionId:'operator:reviewed-manifest:'+sha256};
 const results=[];
 for(const entry of plan.entries){
  let revision=existing.get(entry.id)?.record.revision??null;
  if(mode==='apply'&&entry.outcome!=='UNCHANGED'){
   const h=canonicalHash([sha256,entry.id]),mutationId=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
   const receipt=await store.contribution(actor,mutationId,entry.id,entry.contribution,entry.aliases);revision=receipt.record.revision;
  }
  results.push({id:entry.id,name:entry.name,outcome:entry.outcome,visibility:entry.after.record.visibility,revision});
 }
 return {mode,sha256,results};
}
