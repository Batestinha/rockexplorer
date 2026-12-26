// Records what the real catalogue answers while a dataset is registered the way RockDB's administration does it.
// The recording is the fixture of RockDB's browser test for that screen, so the screen is tested against answers the
// service really gave and against requests the service really accepted.
//
// It runs only when asked:
//   CATALOGUE_CAPTURE_FILE     where to write the recording
//   CATALOGUE_CAPTURE_HELPERS  rock-development's dataset-registration.ts (copied inside this package), which turns the
//                              screen's draft into the declaration that is sent
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import pg from 'pg';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {DatasetCatalogueService} from '../src/dataset-catalogue-service.js';
import {inProcessTasks} from '../src/datasets/tasks.js';
import {migrate} from '../src/migrate.js';
import {asciiGrid} from './dataset-fixtures.js';
import {writeRegionFixtures} from './region-fixtures.js';

const url=process.env.GEOGRAPHY_TEST_DATABASE_URL,target=process.env.CATALOGUE_CAPTURE_FILE,helpers=process.env.CATALOGUE_CAPTURE_HELPERS;
const regionFile=(name:string)=>JSON.parse(readFileSync(resolve(import.meta.dirname,'../../../data/regions',name+'.json'),'utf8')) as Record<string,unknown>;
const actor='7b0e1f0a-3c1d-4a56-9d6c-0d2a5c1f9e10';
type Draft=Record<string,unknown>&{rules:unknown[];processing:boolean};
interface Helpers{
  keyOf(title:string):string;declarationOf(draft:Draft,format:string,detectors?:readonly string[]):Record<string,unknown>;
  draftOf(stored:unknown,suggestion:unknown,identity?:Record<string,unknown>):Draft;statedDraft(identity:Record<string,unknown>,inspection:unknown):Draft;
  resumedDraft(stored:unknown,suggestion:unknown):Draft;uploadName(name:string,taken?:ReadonlySet<string>):string;
}
interface View{id:string;revision:number;format:string;inspection:unknown;suggestion:unknown;declaration:unknown}
const plain=<T>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;

describe.skipIf(!url||!target||!helpers)('dataset catalogue recording',()=>{
  const database='catalogue_capture_'+randomUUID().replaceAll('-','');
  let pool:pg.Pool,admin:pg.Pool,root:string,service:DatasetCatalogueService,ui:Helpers,origin:[number,number];
  beforeAll(async()=>{
    admin=new pg.Pool({connectionString:url!});await admin.query(`CREATE DATABASE "${database}"`);
    const connection=new URL(url!);connection.pathname='/'+database;pool=new pg.Pool({connectionString:connection.href,max:6});
    await migrate(pool,resolve(import.meta.dirname,'../../../db/migrations'));
    root=mkdtempSync(join(tmpdir(),'rx-capture-'));const mount=join(root,'mount');mkdirSync(mount);origin=writeRegionFixtures(mount).spainOrigin;
    service=new DatasetCatalogueService(pool,{uploadRoot:join(root,'uploads'),mounts:{fixtures:mount},uploadBytes:64*1024*1024,groupBytes:128*1024*1024,featureLimit:50_000},inProcessTasks);
    ui=await import(/* @vite-ignore */ resolve(helpers!)) as Helpers;
  },120_000);
  afterAll(async()=>{await pool?.end();if(admin){await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();}if(root)rmSync(root,{recursive:true,force:true});});

  it('records a registration from upload to a paused dataset, a resumed one without a coordinate system, and a second region',async()=>{
    type Exchange={request:Record<string,unknown>;response:unknown};
    const recorder=()=>{const list:Exchange[]=[];return {list,run:async<T>(request:Record<string,unknown>,work:()=>Promise<T>)=>{const response=await work();list.push({request,response:plain(response)});return response;}};};
    await service.installRegion(regionFile('fixture-spain'),actor,randomUUID(),120_000);
    const catalogue=plain(await service.regions()),datasetsBefore=plain(await service.datasets('fixture-spain'));

    // An elevation grid that does not say which coordinate system it uses, left unfinished.
    const later=randomUUID(),laterIdentity={title:'Relieve',key:ui.keyOf('Relieve'),licence:'Fixture licence',attribution:'Fixture',sourceUrl:''};
    await service.storeUpload(later,ui.uploadName('relieve.asc'),0,true,asciiGrid({columns:40,rows:40,west:origin[0],south:origin[1],cell:5,noData:-9999,value:(column,row)=>600+column+row}),actor);
    const laterStarted=await service.start({requestId:later,regionId:'fixture-spain',kind:'ELEVATION',access:{type:'UPLOAD',uploadId:later}},actor) as View;
    await service.declare(later,laterStarted.revision,ui.declarationOf(ui.statedDraft(laterIdentity,laterStarted.inspection),laterStarted.format),actor);
    const registrations=plain(await service.openRegistrations('fixture-spain'));

    // The administrator's walk through the eight steps with a geology file.
    const wizard=recorder(),id=randomUUID(),title='Geología del valle',fileName=ui.uploadName('Geología del valle.geojson');
    const identity={title,key:ui.keyOf(title),licence:'CC BY 4.0',attribution:'Instituto Geológico (fixture)',sourceUrl:''};
    await service.storeUpload(id,fileName,0,true,readFileSync(join(root,'mount/fixture-spain/geology.geojson')),actor);
    const start={operation:'registration.start',registration:{requestId:id,regionId:'fixture-spain',kind:'GEOLOGY',access:{type:'UPLOAD',uploadId:id}}};
    const started=await wizard.run(start,()=>service.start(start.registration,actor)) as View;
    const declare=async(view:View,draft:Draft,detectors:string[]=[])=>{
      const request={operation:'registration.declare',id,expectedRevision:view.revision,declaration:ui.declarationOf(draft,view.format,detectors)};
      return await wizard.run(request,()=>service.declare(id,view.revision,request.declaration,actor)) as View;
    };
    const kept=await declare(started,ui.statedDraft(identity,started.inspection));
    const draft=ui.draftOf(null,started.suggestion,identity);
    draft.rules=[{field:'lithology',values:'granite, quartzite',class:'GEOLOGY_UNIT',suitability:'FAVOURABLE'}];
    const mapped=await declare(kept,draft);
    await wizard.run({operation:'registration.preview',id},()=>service.preview(id));
    draft.processing=true;
    const checked=await declare(mapped,draft);
    await wizard.run({operation:'registration.estimate',id},()=>service.estimate(id));
    const chosen=await declare(checked,draft,['geology-interpretation']);
    const mutationId=randomUUID(),activation={operation:'registration.activate',id,expectedRevision:chosen.revision,mutationId,detectors:['geology-interpretation']};
    const activated=await wizard.run(activation,()=>service.activate(id,chosen.revision,mutationId,activation.detectors,actor,120_000)) as {created:boolean;dataset:{id:string}};
    expect(activated.created).toBe(true);
    const datasetsAfter=plain(await service.datasets('fixture-spain')),dataset=plain(await service.dataset(activated.dataset.id));
    const pause={operation:'dataset.change',id:dataset.id,expectedRevision:dataset.revision,mutationId:randomUUID(),change:{action:'PAUSE'}};
    await wizard.run(pause,()=>service.change(dataset.id,dataset.revision,pause.change,pause.mutationId,actor));
    const datasetPaused=plain(await service.dataset(dataset.id));

    // The unfinished registration, opened again and then discarded.
    const resume=recorder();
    const read=await resume.run({operation:'registration.read',id:later},()=>service.read(later)) as View;
    const resumed={operation:'registration.declare',id:later,expectedRevision:read.revision,declaration:ui.declarationOf(ui.resumedDraft(read.declaration,read.suggestion),read.format)};
    const declared=await resume.run(resumed,()=>service.declare(later,read.revision,resumed.declaration,actor)) as View;
    await resume.run({operation:'registration.preview',id:later},()=>service.preview(later));
    await resume.run({operation:'registration.abandon',id:later,expectedRevision:declared.revision},()=>service.abandon(later,declared.revision,actor));

    // A second region, in another hemisphere, from its configuration file.
    const install={operation:'region.install',configuration:regionFile('fixture-austral'),mutationId:randomUUID()};
    const installed=plain(await service.installRegion(install.configuration,actor,install.mutationId,120_000)),catalogueAfter=plain(await service.regions());

    writeFileSync(target!,JSON.stringify({recorded:'services/geography-api/test/dataset-catalogue-capture.integration.test.ts',fileName,catalogue,datasetsBefore,registrations,
      wizard:wizard.list,datasetsAfter,dataset,datasetPaused,resume:resume.list,install:{request:install,response:installed},catalogueAfter},null,1));
  },240_000);
});
