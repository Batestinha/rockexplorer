import {upgradeContractV2} from './upgrade-contract-v2.js';
import {CreationEvidenceSchema} from './legacy-starting-grades.js';
import {constants} from 'node:fs';
import {ClimbingStore} from './store.js';
import {runApproachTerminalPass,runApproachDerivationsPass,derivationsScope} from './approach-terminal-schedule.js';
import {terrainFromEnvironment} from './terrain-sampler.js';
import {approachDerivationsEnabled} from './approach-derivations.js';
import {repairUnbackedCorrections} from './repair-unbacked-corrections.js';
import {open,readFile,unlink} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import pg from 'pg';
import {z} from 'zod';
import {installBackfill,planBackfill} from './backfill.js';
import {parseLegacyExport,convertLegacyExports} from './legacy-backfill.js';
import {canonicalHash} from './canonical-hash.js';
import {canonicalValue} from '../../../dist/climbing/record-state.js';
import {compareSourceHistory} from './source-import.js';
import {refreshSectorOutlines} from './refresh-sector-outlines.js';
import {refreshGrades} from './refresh-grades.js';
import {repairAutomaticGrouping} from './repair-grouping.js';
import {restoreAccessMetadata} from './restore-access-metadata.js';
import {repairContainerHierarchy} from './repair-container-hierarchy.js';
import {repairSourceAccess} from './repair-source-access.js';
import {retireUnverifiedImports} from './retire-unverified-imports.js';
import {repairSourceIntegrity} from './repair-source-integrity.js';
import {repairAccessParents} from './repair-access-parents.js';
import {approachNetworkFromEnvironment} from './approach-network-client.js';
import {applyApproachExposureV2,setApproachExposureV2} from './approach-exposure-gate.js';
import {applyUnnamedApproaches} from './unnamed-approaches.js';
import {applySnapshotRetainedAliases} from './retained-aliases.js';
import {summarizeImportFindings} from './import-findings.js';
import {importFacilities} from './facility-import.js';
import {resetCorrections} from './reset-corrections.js';
import {clearMigrationCorrections,parseClearPlan} from './clear-migration-corrections.js';
import {withdrawSource} from './withdraw-source.js';
import {CLIMBING_MIGRATIONS} from './migrations.js';
import {applySketchParkings} from './sketch-parkings.js';
import {applyApproachPassages} from './approach-passages-gate.js';
import {applyApproachRocks} from './approach-rocks-gate.js';
import {applyTraceGaps} from './trace-gaps-gate.js';
import {applyRouteStubs} from './route-stubs-gate.js';

async function privateInput(path:string,maximum:number){
  if(!isAbsolute(path))throw Error('An absolute private input path is required');
  const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const st=await fd.stat();if(!st.isFile()||st.size<1||st.size>maximum||(st.mode&0o077)!==0)throw Error('Invalid private input');
    return await fd.readFile('utf8');}finally{await fd.close();}
}
const command=z.enum(['archive-placeholders','clear-migration-corrections','reverse-merge','match-identities','preview-guide-access','upgrade-contract-v2','activate-contract-v2','withdraw-source','migrate','import-facilities','approach-terminals','approach-derivations','approach-border-audit','unverified-audit','obsolete-records','repair-unbacked-corrections','convert','plan','backfill','compare','refresh-sector-outlines','refresh-grades','repair-grouping','repair-container-hierarchy','restore-access-metadata','repair-source-access','retire-unverified-imports','repair-source-integrity','repair-access-parents','import-findings','reset-corrections','approach-placeholder-names','project-routes','archived-twins']).parse(process.argv[2]);
let pool:pg.Pool|undefined;
// Operator passes resolve records exactly as the API does: GUIDE_SKETCH estimates only with CLIMBING_SKETCH_PARKINGS on.
applySketchParkings(process.env);
// Operator writes keep the same passages gate as the API.
applyApproachPassages(process.env);
applyApproachRocks(process.env);applyTraceGaps(process.env);
applyRouteStubs(process.env);
// Operator writes name unnamed approaches as the API does (#145).
applyUnnamedApproaches(process.env);
// Operator snapshots (release identity checks) list aliases as the API does.
applySnapshotRetainedAliases(process.env);
try{
  if(command==='convert'){
    const rd=parseLegacyExport(await privateInput(z.string().parse(process.argv[3]),512*1024*1024),'rockdev');
    const db=parseLegacyExport(await privateInput(z.string().parse(process.argv[4]),512*1024*1024),'rockdb');
    const plan=convertLegacyExports(rd,db,z.string().uuid().parse(process.argv[5])),path=z.string().parse(process.argv[6]);
    if(!isAbsolute(path))throw Error('An absolute new snapshot path is required');
    const fd=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try{await fd.writeFile(JSON.stringify(plan.snapshot));await fd.sync();}
    catch(error){await unlink(path);throw error;}finally{await fd.close();}
    console.info(JSON.stringify(plan.receipt));
  }else if(command==='plan'){
    const plan=planBackfill(JSON.parse(await privateInput(z.string().parse(process.argv[3]),512*1024*1024)));
    console.info(JSON.stringify(plan.receipt));
  }else{
    pool=new pg.Pool({connectionString:(await privateInput(z.string().parse(process.env.CLIMBING_DATABASE_URL_FILE),4096)).trim(),max:1,
      connectionTimeoutMillis:5000,query_timeout:60000,options:'-c jit=off'});
    if(command==='migrate'){
      const exists=(await pool.query("SELECT to_regclass('climbing.migrations') relation")).rows[0].relation;
      let version=exists?Number((await pool.query('SELECT max(version) version FROM climbing.migrations')).rows[0].version):0;
      for(const [next,file] of CLIMBING_MIGRATIONS)if(version<next){
        await pool.query(await readFile(new URL('../../../db/climbing/'+file,import.meta.url),'utf8'));version=next;
      }
      console.info(JSON.stringify({schema:'climbing',version}));
    }else if(command==='reverse-merge'){
      console.info(JSON.stringify(await new ClimbingStore(pool).reverseMerge(z.string().uuid().parse(process.argv[3]),z.string().uuid().parse(process.argv[4]),process.argv[5])));
    }else if(command==='match-identities'){
      console.info(JSON.stringify({merged:await new ClimbingStore(pool).reconcileIdentities()}));
    }else if(command==='preview-guide-access'){
      const after=process.argv[3]??'',limit=z.coerce.number().int().min(1).max(250).parse(process.argv[4]??100);
      const values=(await pool.query(`SELECT id,revision,state->'record' AS record FROM climbing.records
        WHERE id>$1 AND state#>>'{record,stage}'<>'ARCHIVED' AND (
          state#>>'{record,kind}' IN ('PATH_SEGMENT','PARKING','APPROACH') OR
          state#>'{record,media}' @> '[{"kind":"SOURCE_MAP"}]'::jsonb)
        ORDER BY id LIMIT $2`,[after,limit+1])).rows;
      const rows=values.slice(0,limit).map(({id,revision,record})=>({id,revision,kind:record.kind,
        sources:record.sources,parkingEstimate:record.parkingEstimate?.basis??null,
        unboundFreeSections:record.kind==='PATH_SEGMENT'?(record.pathSections??[{mode:'FREE'}]).filter((s:{mode:string;path?:unknown})=>s.mode==='FREE'&&!s.path).length:0,
        mapIds:[...new Set(record.media.filter((m:{kind:string})=>m.kind==='SOURCE_MAP').map((m:{source:{mapId:string}})=>m.source.mapId))]}));
      console.info(JSON.stringify({rows,next:values.length>limit?rows.at(-1)?.id:null}));
    }else if(command==='upgrade-contract-v2'){
      const evidence=process.argv[5]?CreationEvidenceSchema.parse(JSON.parse(await privateInput(process.argv[5],16*1024*1024))):undefined;
      console.info(JSON.stringify(await upgradeContractV2(pool,z.string().uuid().parse(process.argv[3]),
        process.argv[4]==='-'?undefined:process.argv[4],evidence?.requests)));
    }else if(command==='activate-contract-v2'){
      const evidence=z.object({contract:z.literal('rocksuite.release-evidence.v2'),artifactIntegrity:z.string().startsWith('sha512-'),
        applications:z.tuple([z.literal('rockexplorer'),z.literal('rockingest'),z.literal('rockdev'),z.literal('rockdb')]),
        upgradeMutationId:z.string().uuid(),ratingHistoryOutboxDrained:z.literal(true),checksPassed:z.literal(true)}).strict()
        .parse(JSON.parse(await privateInput(z.string().parse(process.argv[3]),65536)));
      const updated=await pool.query(`UPDATE climbing.contract_activation SET active=true,release_evidence=$1,activated_at=clock_timestamp()
        WHERE version=2 AND NOT active AND EXISTS(SELECT 1 FROM climbing.mutations WHERE actor='service:contract-v2' AND mutation_id=$2) RETURNING version`,
        [JSON.stringify(evidence),evidence.upgradeMutationId]);
      console.info(JSON.stringify({activated:updated.rowCount===1}));
    }else if(command==='withdraw-source'){
      // Optional record ids scope a recall to invalid source materialisations.
      // '-' previews that scope without a hash; apply binds the exact preview.
      console.info(JSON.stringify(await withdrawSource(pool,z.string().uuid().parse(process.argv[3]),z.string().uuid().parse(process.argv[4]),z.string().parse(process.argv[5]),
        process.argv[6]==='-'?undefined:process.argv[6],process.argv[7]?.split(','))));
    }else if(command==='import-facilities'){
      console.info(JSON.stringify(await importFacilities(pool,z.enum(['preview','apply']).parse(process.argv[3]),JSON.parse(await privateInput(z.string().parse(process.argv[4]),4*1024*1024)))));
    }else if(command==='refresh-sector-outlines'){
      // `refresh-sector-outlines <mutation-uuid> [all]`: a forced outline pass; `all` republishes every shape.
      console.info(JSON.stringify(await refreshSectorOutlines(pool,z.string().uuid().parse(process.argv[3]),
        {all:z.enum(['all']).optional().parse(process.argv[4])==='all'})));
    }else if(command==='refresh-grades'){
      console.info(JSON.stringify(await refreshGrades(pool,z.string().uuid().parse(process.argv[3]))));
    }else if(command==='repair-grouping'){
      console.info(JSON.stringify(await repairAutomaticGrouping(pool,z.string().uuid().parse(process.argv[3]),z.string().uuid().parse(process.argv[4]))));
    }else if(command==='repair-container-hierarchy'){
      console.info(JSON.stringify(await repairContainerHierarchy(pool,z.string().uuid().parse(process.argv[3]))));
    }else if(command==='repair-source-access'){
      // The same CLIMBING_GEOGRAPHY_* configuration as the API re-snaps imported lines onto the current network release.
      const approachNetwork=await approachNetworkFromEnvironment((name,maximum)=>privateInput(z.string().parse(process.env[name]),maximum));
      console.info(JSON.stringify(await repairSourceAccess(pool,z.string().uuid().parse(process.argv[3]),process.argv[4],approachNetwork)));
    }else if(command==='retire-unverified-imports'){
      // `retire-unverified-imports MUTATION_UUID [PREVIEW_SHA256]`: a read-only preview that proves it wrote nothing,
      // then apply with the preview's planSha256. Run after the producer's PENDING_COMPLETION withdrawals.
      console.info(JSON.stringify(await retireUnverifiedImports(pool,z.string().uuid().parse(process.argv[3]),process.argv[4])));
    }else if(command==='repair-source-integrity'){
      const approachNetwork=await approachNetworkFromEnvironment((name,maximum)=>privateInput(z.string().parse(process.env[name]),maximum));
      console.info(JSON.stringify(await repairSourceIntegrity(pool,z.string().uuid().parse(process.argv[3]),process.argv[4],approachNetwork)));
    }else if(command==='repair-unbacked-corrections'){
      // `repair-unbacked-corrections preview|apply <mutation-uuid>`: positions a migration froze as corrections after their source withdrew them.
      console.info(JSON.stringify(await repairUnbackedCorrections(pool,z.enum(['preview','apply']).parse(process.argv[3]),z.string().uuid().parse(process.argv[4]))));
    }else if(command==='approach-terminals'){
      // `approach-terminals preview|apply [approach-id,...]`: a scoped repair uses the same planner and
      // optimistic write boundary, without advancing the global background watermark past unrelated work.
      const mode=z.enum(['preview','apply']).parse(process.argv[3]);
      const ids=process.argv[4]===undefined?undefined:z.array(z.string().uuid()).min(1).max(64).parse(process.argv[4].split(','));
      const approachNetwork=await approachNetworkFromEnvironment((name,maximum)=>privateInput(z.string().parse(process.env[name]),maximum));
      const store=new ClimbingStore(pool);
      const pass=ids?await store.approachTerminals(approachNetwork,{apply:mode==='apply',only:new Set(ids),computed:approachDerivationsEnabled(process.env)}):
        mode==='apply'?await runApproachTerminalPass(pool,store,approachNetwork,{computed:approachDerivationsEnabled(process.env)}):await store.approachTerminals(approachNetwork,{apply:false});
      const count=(key:'outcome'|'route')=>pass.plan.entries.reduce<Record<string,number>>((o,e)=>(o[String(e[key])]=(o[String(e[key])]??0)+1,o),{});
      console.info(JSON.stringify({mode,through:pass.through,mutationId:pass.mutationId,stale:pass.stale,approaches:pass.plan.entries.length,
        changedRecords:pass.plan.changed.size,createdExtensions:pass.plan.created.size,outcomes:count('outcome'),routes:count('route'),entries:pass.plan.entries,parkings:pass.plan.parkings,computed:pass.plan.computed}));
    }else if(command==='approach-border-audit'){
      // `approach-border-audit`: read-only. Every drawn approach must end on its sector's current outline (2.4.6). Exits 1
      // when anything fails, so a release check or a timer can gate on it.
      const audit=await new ClimbingStore(pool).approachBorderAudit();
      console.info(JSON.stringify(audit));if(!audit.ok)process.exitCode=1;
    }else if(command==='unverified-audit'){
      // `unverified-audit`: read-only. Stored unverified marks match the owner's rules and a marking source (2.6.0). Exits 1
      // on a mismatch, so a release check can gate on it.
      const audit=await new ClimbingStore(pool).unverifiedAudit();
      console.info(JSON.stringify(audit));if(!audit.ok)process.exitCode=1;
    }else if(command==='approach-placeholder-names'||command==='project-routes'){
      // `<repair> preview|rehearse|apply <plan sha256> [readers-checked who@time]` (record-repairs.ts; plan
      // docs/approach-placeholder-names.md): preview reads, rehearse writes and rolls back with its proof, apply writes the plan.
      const mode=z.enum(['preview','rehearse','apply']).parse(process.argv[3]);
      const result=await new ClimbingStore(pool).recordRepair(command,{mode,
        ...(mode==='apply'?{expectedSha256:z.string().regex(/^[a-f0-9]{64}$/u).parse(process.argv[4])}:{}),
        ...(process.argv[5]?{readersChecked:z.string().min(3).max(120).parse(process.argv[5])}:{})});
      const tally=(key:'kind'|'stage')=>result.entries.reduce<Record<string,number>>((o,e)=>(o[e[key]]=(o[e[key]]??0)+1,o),{});
      console.info(JSON.stringify({...result,kinds:tally('kind'),stages:tally('stage')}));
    }else if(command==='archive-placeholders'){
      // `archive-placeholders preview|rehearse|apply <ids file> [plan sha256] [approved who@time]` (record-repairs.ts, e7
      // 2026-11-22): the reviewed id list, one per line (a private file); every id must prove out or nothing is planned.
      const mode=z.enum(['preview','rehearse','apply']).parse(process.argv[3]);
      const ids=(await privateInput(z.string().parse(process.argv[4]),1024*1024)).split(/\s+/u).filter(Boolean).map(id=>z.string().uuid().parse(id));
      const result=await new ClimbingStore(pool).recordRepair('archive-placeholders',{mode,ids,
        ...(mode==='apply'?{expectedSha256:z.string().regex(/^[a-f0-9]{64}$/u).parse(process.argv[5]),readersChecked:z.string().min(3).max(120).parse(process.argv[6])}:{})});
      const tally=(key:'kind'|'stage')=>result.entries.reduce<Record<string,number>>((o,e)=>(o[e[key]]=(o[e[key]]??0)+1,o),{});
      console.info(JSON.stringify({...result,kinds:tally('kind'),stages:tally('stage')}));
    }else if(command==='archived-twins'){
      // `archived-twins preview|rehearse|apply <plan sha256> <approved who@time>` (archived-twins.ts, 2.8.4): merges each archived
      // twin into its live twin. preview reads; rehearse merges, proves and rolls back; apply needs the reviewed sha and approval.
      const mode=z.enum(['preview','rehearse','apply']).parse(process.argv[3]);
      const result=await new ClimbingStore(pool).archivedTwins({mode,
        ...(mode==='apply'?{expectedSha256:z.string().regex(/^[a-f0-9]{64}$/u).parse(process.argv[4]),approvedBy:z.string().min(3).max(120).parse(process.argv[5])}:{})});
      console.info(JSON.stringify(result));
    }else if(command==='merge-archived'){
      // `merge-archived <source id> <target id> preview|rehearse|apply <plan sha256> <approved who@time> <decision>` (merge-archived.ts,
      // r2111): one reviewed merge of an archived record into an archived record; both stay archived, no correction is written.
      const sourceId=z.string().uuid().parse(process.argv[3]),targetId=z.string().uuid().parse(process.argv[4]);
      const mode=z.enum(['preview','rehearse','apply']).parse(process.argv[5]);
      const result=await new ClimbingStore(pool).mergeArchived({mode,sourceId,targetId,
        ...(mode==='apply'?{expectedSha256:z.string().regex(/^[a-f0-9]{64}$/u).parse(process.argv[6]),approvedBy:z.string().min(3).max(120).parse(process.argv[7]),
          decision:z.string().min(3).max(300).parse(process.argv[8])}:{})});
      console.info(JSON.stringify(result));
    }else if(command==='obsolete-records'){
      // `obsolete-records preview|apply`: the automatic LEGACY_PIPELINE pass, run once by hand (the flip check's preview).
      const mode=z.enum(['preview','apply']).parse(process.argv[3]);
      const pass=await new ClimbingStore(pool).obsoleteRecords({apply:mode==='apply'});
      const count=(key:'change'|'kind')=>pass.entries.reduce<Record<string,number>>((o,e)=>(o[e[key]]=(o[e[key]]??0)+1,o),{});
      console.info(JSON.stringify({mode,through:pass.through,mutationId:pass.mutationId,records:pass.entries.length,changes:count('change'),kinds:count('kind'),entries:pass.entries}));
    }else if(command==='approach-derivations'){
      // `approach-derivations preview|apply [approach-or-sector-id,...]`: a preview reads the terrain and writes nothing,
      // proven by the change sequence and the mutation count before and after; apply (unscoped) seeds the pass's watermark.
      const mode=z.enum(['preview','apply']).parse(process.argv[3]);
      if(mode==='apply'&&!approachDerivationsEnabled(process.env))throw Error('approach-derivations apply needs CLIMBING_APPROACH_DERIVATIONS=on:readers-checked:<who/when>');
      // `--exposure-v2` previews the v2 metrics before the flip (read-only); apply follows CLIMBING_APPROACH_EXPOSURE_V2 only.
      const v2Preview=process.argv.includes('--exposure-v2'),args=process.argv.slice(4).filter(a=>a!=='--exposure-v2');
      if(v2Preview&&mode==='apply')throw Error('--exposure-v2 is a preview; apply follows CLIMBING_APPROACH_EXPOSURE_V2');
      const network=await approachNetworkFromEnvironment((name,maximum)=>privateInput(z.string().parse(process.env[name]),maximum));
      if(v2Preview)setApproachExposureV2({network});else applyApproachExposureV2(process.env,network);
      const ids=args[0]===undefined?undefined:z.array(z.string().uuid()).min(1).max(64).parse(args[0].split(','));
      const terrain=await terrainFromEnvironment((name,maximum)=>privateInput(z.string().parse(process.env[name]),maximum));
      const db=pool!,store=new ClimbingStore(db),probe=async()=>(await db.query<{changes:string;mutations:string;records:string}>(`SELECT
        (SELECT coalesce(max(sequence),0)::text FROM climbing.changes) changes,(SELECT count(*)::text FROM climbing.mutations) mutations,
        (SELECT md5(string_agg(id||':'||(state->'record'->>'revision'),',' ORDER BY id)) FROM climbing.records) records`)).rows[0]!;
      const before=await probe(),sampler=terrain?.();
      const pass=ids?await store.approachDerivations(sampler,{apply:mode==='apply',only:new Set(ids)}):
        mode==='apply'?await runApproachDerivationsPass(db,store,terrain):await store.approachDerivations(sampler,{apply:false});
      const after=await probe(),count=(pick:(e:typeof pass.plan.entries[number])=>unknown)=>pass.plan.entries.reduce<Record<string,number>>((o,e)=>(o[String(pick(e))]=(o[String(pick(e))]??0)+1,o),{});
      console.info(JSON.stringify({mode,scope:derivationsScope(sampler?.pin),through:pass.through,mutationId:pass.mutationId,stale:pass.stale,
        wroteNothing:mode==='preview'?before.changes===after.changes&&before.mutations===after.mutations&&before.records===after.records:undefined,before,after,
        approaches:pass.plan.entries.length,changedRecords:pass.plan.changed.size,deferredSectors:pass.plan.deferred.length,errors:pass.plan.entries.filter(e=>e.error).length,
        steepness:count(e=>e.steepnessStars),exposure:count(e=>e.exposure),basis:count(e=>e.basis),preferred:count(e=>e.preferred),entries:pass.plan.entries}));
    }else if(command==='clear-migration-corrections'){
      // e7 2026-11-21 (correction provenance): clear correction fields a migration or service wrote, never a person's.
      // clear-migration-corrections preview|apply <mutation-uuid> <id>:<field>+<field>,<id>:<field>… [plan-hash]
      console.info(JSON.stringify(await clearMigrationCorrections(pool,z.enum(['preview','apply']).parse(process.argv[3]),z.string().uuid().parse(process.argv[4]),
        parseClearPlan(z.string().parse(process.argv[5])),process.argv[6])));
    }else if(command==='reset-corrections'){
      // The editor's reset, run by the owner: drop one field's human correction on the named records so the
      // source resolution shows again. reset-corrections <mutation-uuid> <field> <record-id>[,<record-id>...]
      console.info(JSON.stringify(await resetCorrections(pool,z.string().uuid().parse(process.argv[3]),z.string().parse(process.argv[4]),z.string().parse(process.argv[5]).split(','))));
    }else if(command==='import-findings'){
      // What imports still lack, by reason and by source: the same rows the API serves editors and producers.
      console.info(JSON.stringify(await summarizeImportFindings(pool)));
    }else if(command==='repair-access-parents'){
      console.info(JSON.stringify(await repairAccessParents(pool,z.string().uuid().parse(process.argv[3]),process.argv[4])));
    }else if(command==='restore-access-metadata'){
      console.info(JSON.stringify(await restoreAccessMetadata(pool,z.string().uuid().parse(process.argv[3]),process.argv[4])));
    }else{
      const input=JSON.parse(await privateInput(z.string().parse(process.argv[3]),512*1024*1024));
      if(command==='backfill')console.info(JSON.stringify(await installBackfill(pool,input,z.string().regex(/^[a-f0-9]{64}$/u).parse(process.argv[4]))));
      else{
        const plan=planBackfill(input);
        const receipt=(await pool.query('SELECT snapshot_sha256,receipt FROM climbing.backfills WHERE snapshot_id=$1',[plan.snapshot.snapshotId])).rows[0];
        if(receipt?.snapshot_sha256!==plan.receipt.snapshotSha256)throw Error('Snapshot receipt mismatch');
        let compared=0;
        for(const entry of plan.snapshot.entries){
          const row=(await pool.query('SELECT state FROM climbing.records WHERE id=$1',[entry.state.record.id])).rows[0];
          if(JSON.stringify(row?.state)!==JSON.stringify(entry.state)){
            // PostgreSQL jsonb key order is intentionally immaterial.
            if(canonicalValue(row?.state)!==canonicalValue(entry.state))throw Error('Record comparison mismatch');
          }
          compared++;
        }
        if(Number((await pool.query('SELECT count(*) n FROM climbing.records')).rows[0].n)!==compared)throw Error('Unexpected core records');
        const aliases=(await pool.query('SELECT alias,record_id FROM climbing.aliases ORDER BY alias COLLATE "C"')).rows.map(r=>[r.alias,r.record_id]);
        if(canonicalHash(aliases)!==plan.receipt.aliasesSha256)throw Error('Alias comparison mismatch');
        const originals=new Map([...plan.snapshot.entries.flatMap(e=>e.originals.map(o=>({...o,recordId:e.state.record.id}))),
          ...plan.snapshot.supportingOriginals.map(o=>({...o,recordId:null}))].map(o=>[o.origin+':'+o.id,o]));
        let origin='',legacy='',originalsCompared=0;
        while(true){
          const rows=(await pool.query(`SELECT record_id,origin,legacy_id,legacy_revision,payload_sha256,payload FROM climbing.imported_records
            WHERE (origin COLLATE "C",legacy_id COLLATE "C")>($1 COLLATE "C",$2 COLLATE "C") ORDER BY origin COLLATE "C",legacy_id COLLATE "C" LIMIT 1000`,[origin,legacy])).rows;
          if(!rows.length)break;
          for(const row of rows){const expected=originals.get(row.origin+':'+row.legacy_id);
            if(!expected||expected.recordId!==row.record_id||expected.revision!==row.legacy_revision||expected.sha256!==row.payload_sha256||
              canonicalHash(row.payload)!==expected.sha256)throw Error('Original evidence comparison mismatch');
            originalsCompared++;origin=row.origin;legacy=row.legacy_id;
          }
        }
        if(originalsCompared!==originals.size)throw Error('Missing original evidence');
        const client=await pool.connect();let sourceHistory;
        try{sourceHistory=await compareSourceHistory(client,plan.snapshot.snapshotId);}finally{client.release();}
        console.info(JSON.stringify({snapshotId:plan.snapshot.snapshotId,compared,aliasesCompared:aliases.length,originalsCompared,sourceHistory,matched:true}));
      }
    }
  }
}catch(error){console.error(JSON.stringify({event:'climbing-operator-failed',reason:error instanceof Error?error.message:'Operation failed'}));process.exitCode=1;}
finally{await pool?.end();}
