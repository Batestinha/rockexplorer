import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {describe,it,expect} from 'vitest';
import pg from 'pg';
import {emptySourceFields} from '../src/source-record.js';
import {newHumanRecord,RecordStateSchema} from '../../../src/climbing/record-state.js';

const connectionString=process.env.CLIMBING_TEST_DATABASE_URL;
(connectionString?describe:describe.skip)('public-record migration',()=>{
  it('updates only current privacy metadata, audits changes and preserves protected media and original history',async()=>{
    const url=new URL(connectionString!);
    if(!['localhost','127.0.0.1'].includes(url.hostname)||url.pathname!=='/climbing_test')throw Error('Isolated database required');
    const admin=new pg.Pool({connectionString}),database='public_test_'+randomUUID().replaceAll('-','');
    let pool:pg.Pool|undefined;
    try{
      await admin.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;pool=new pg.Pool({connectionString:url.href});
      await pool.query('CREATE EXTENSION postgis');
      for(const file of ['001_core','002_backfill','003_read_scope','004_projection_scope','005_source_ledger','006_editor_archive','007_editor_evidence','008_grouping','009_media_providers','010_container_levels','011_import_findings','012_reference_trigger_paths','013_outline_reconciler','014_approach_terminals','015_roped_climbing','016_climbing_facilities'])
        await pool.query(await readFile(new URL('../../../db/climbing/'+file+'.sql',import.meta.url),'utf8'));
      const original=new Map<string,unknown>();
      for(const [id,visibility] of [['public','PUBLIC'],['members','MEMBERS'],['private','PRIVATE']] as const){
        const state=newHumanRecord({id,revision:1,...emptySourceFields('REGION',id)});
        state.record.media=[{id:'evidence-'+id,kind:'PHOTO',assetId:'protected-'+id,revision:1,problemIds:[],visibility:'PRIVATE'}];
        const legacy=JSON.parse(JSON.stringify(state));
        legacy.record.visibility=visibility;
        if(visibility!=='PUBLIC'){legacy.corrections.visibility=visibility;legacy.derivations={visibility};}
        original.set(id,legacy);
        await pool.query('INSERT INTO climbing.records(id,revision,state) VALUES($1,1,$2)',[id,JSON.stringify(legacy)]);
        await pool.query("INSERT INTO climbing.changes(record_id,revision,operation,actor,decision_id,mutation_id,state) VALUES($1,1,'CREATE','fixture','fixture',$2,$3)",[id,randomUUID(),JSON.stringify(legacy)]);
      }
      await pool.query(await readFile(new URL('../../../db/climbing/017_public_records.sql',import.meta.url),'utf8'));
      await pool.query(await readFile(new URL('../../../db/climbing/018_rocksuite_climbs.sql',import.meta.url),'utf8'));
      const rows=(await pool.query('SELECT id,revision,state FROM climbing.records ORDER BY id')).rows;
      for(const row of rows){
        expect(row.state.record.visibility).toBe('PUBLIC');expect(Number(row.revision)).toBe(row.id==='public'?1:2);
        expect(row.state.corrections).not.toHaveProperty('visibility');expect(row.state.derivations??{}).not.toHaveProperty('visibility');
        expect(row.state.record.media[0].visibility).toBe('PRIVATE');
        expect(RecordStateSchema.parse(row.state).record.id).toBe(row.id);
      }
      expect((await pool.query("SELECT count(*)::int n FROM climbing.changes WHERE actor='service:rockexplorer:public-records'")).rows[0].n).toBe(2);
      for(const row of (await pool.query('SELECT record_id,state FROM climbing.changes WHERE revision=1')).rows)
        expect(row.state).toEqual(original.get(row.record_id));
      expect((await pool.query("SELECT id FROM climbing.readable_ids(ARRAY['PUBLIC']) ORDER BY id")).rows.map(r=>r.id)).toEqual(['members','private','public']);
      await expect(pool.query("UPDATE climbing.records SET state=jsonb_set(state,'{record,visibility}','\"PRIVATE\"') WHERE id='public'"))
        .rejects.toMatchObject({code:'23514'});
    }finally{await pool?.end();await admin.query(`DROP DATABASE IF EXISTS ${database}`);await admin.end();}
  });
});
