import type {Pool} from 'pg';
import {z} from 'zod';
import {EditableRecordFieldsSchema,RecordIdSchema} from '../../../dist/climbing/model.js';
import {RecordStateSchema} from '../../../dist/climbing/record-state.js';
import {ClimbingStore} from './store.js';
import {canonicalHash} from './canonical-hash.js';

/** The editor's "reset to source" for one field, run by the owner's operator on named
 * records: the human correction is dropped and the record resolves the field from its
 * source contributions and owner derivations again. Each record gets its own mutation
 * identity derived from the operator's, so a rerun replays instead of editing twice. */
export async function resetCorrections(pool:Pool,mutationId:string,rawField:string,rawIds:readonly string[]){
  const field=EditableRecordFieldsSchema.keyof().parse(rawField),ids=z.array(RecordIdSchema).min(1).max(100).parse(rawIds);
  const store=new ClimbingStore(pool),actor={id:'service:rockexplorer:reset-corrections',decisionId:'operator:'+mutationId};
  const results:{id:string;name:string;kind:string;revision:number;outcome:'reset'|'no_correction'|'no_source'}[]=[];
  for(const id of ids){
    const row=(await pool.query('SELECT state FROM climbing.records WHERE id=coalesce((SELECT record_id FROM climbing.aliases WHERE alias=$1),$1)',[id])).rows[0];
    if(!row)throw Error('Record unavailable: '+id);
    const state=RecordStateSchema.parse(row.state),record=state.record;
    const base={id:record.id,name:record.name,kind:record.kind,revision:record.revision};
    if(!Object.hasOwn(state.corrections,field)){results.push({...base,outcome:'no_correction'});continue;}
    if(!state.contributions.some(c=>!c.withdrawn)){results.push({...base,outcome:'no_source'});continue;}
    const h=canonicalHash([mutationId,record.id]),perRecord=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
    const receipt=await store.edit(actor,record.id,{mutationId:perRecord,expectedRevision:record.revision,patch:{},reset:[field]});
    results.push({...base,revision:receipt.record.revision,outcome:'reset'});
  }
  return {mutationId,field,results};
}
