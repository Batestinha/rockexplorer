import {createHash} from 'node:crypto';
import {z} from 'zod';
import {canonicalJson} from '@topomare/geography-contracts';
import type {DatabasePool} from './database.js';
export const QuotaHandoffSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('topomare.geography-quota-handoff.v1'),id:z.string().uuid(),producer:z.enum(['rockdb','rockdev']),observedAt:z.string().datetime(),usage:z.array(z.object({provider:z.literal('geoapify'),day:z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),requests:z.number().int().nonnegative().max(10000000)}).strict()).max(400)}).strict().refine(p=>new Set(p.usage.map(u=>u.provider+':'+u.day)).size===p.usage.length,'Duplicate usage day');
// A replay or a delayed pre-cutover observation cannot reset live consumption.
export async function importQuotaHandoff(pool:DatabasePool,raw:unknown){
  const packet=QuotaHandoffSchema.parse(raw),sha256=createHash('sha256').update(canonicalJson(packet)).digest('hex'),client=await pool.connect();
  try{await client.query('BEGIN');await client.query("SELECT pg_advisory_xact_lock(hashtextextended('rockexplorer:quota-handoff',0))");
    const receipt=(await client.query('SELECT sha256 FROM rockexplorer.quota_handoffs WHERE id=$1',[packet.id])).rows[0];
    if(receipt){if(receipt.sha256!==sha256)throw Error('Quota handoff identity changed');await client.query('COMMIT');return {id:packet.id,sha256,replayed:true};}
    for(const usage of packet.usage){
      const prior=(await client.query('SELECT requests FROM rockexplorer.quota_handoff_watermarks WHERE producer=$1 AND provider=$2 AND day=$3 FOR UPDATE',[packet.producer,usage.provider,usage.day])).rows[0];
      const delta=Math.max(0,usage.requests-Number(prior?.requests??0));
      if(delta>0)await client.query(`INSERT INTO rockexplorer.geographic_search_usage(provider,day,requests) VALUES($1,$2,$3) ON CONFLICT(provider,day) DO UPDATE SET requests=geographic_search_usage.requests+excluded.requests`,[usage.provider,usage.day,delta]);
      await client.query(`INSERT INTO rockexplorer.quota_handoff_watermarks(producer,provider,day,requests) VALUES($1,$2,$3,$4) ON CONFLICT(producer,provider,day) DO UPDATE SET requests=greatest(quota_handoff_watermarks.requests,excluded.requests)`,[packet.producer,usage.provider,usage.day,usage.requests]);
    }
    await client.query('INSERT INTO rockexplorer.quota_handoffs(id,producer,sha256,body) VALUES($1,$2,$3,$4)',[packet.id,packet.producer,sha256,packet]);await client.query('COMMIT');return {id:packet.id,sha256,replayed:false};
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
