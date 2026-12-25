import {existsSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {afterAll,describe,expect,it} from 'vitest';
import {DatasetDeclarationSchema} from '@topomare/geography-contracts';
import {hashFile,inProcessTasks,isolatedTasks} from '../src/datasets/tasks.js';
import type {CatalogueFeature} from '../src/datasets/ingest.js';
import {geopackage,geotiff,las,text} from './dataset-fixtures.js';

// The isolated worker runs the built service; `npm run build:geography` produces it.
const entry=resolve(import.meta.dirname,'../dist/datasets/worker.js');
const work=mkdtempSync(join(tmpdir(),'rx-worker-'));
afterAll(()=>rmSync(work,{recursive:true,force:true}));
const SPAIN:[number,number,number,number]=[-4,39,-3,40];
const store=(name:string,bytes:Uint8Array|string)=>{const path=join(work,name);writeFileSync(path,bytes);return {name,path};};
const rock=store('rock.geojson',JSON.stringify({type:'FeatureCollection',features:Array.from({length:1200},(_,index)=>({type:'Feature',properties:{ref:'R'+index,type:index%2?'crag':'block'},
  geometry:{type:'Point',coordinates:[-3.9+index/2000,39.5]}}))}));
const declaration=DatasetDeclarationSchema.parse({key:'rock',title:'Rock',kind:'FEATURES',format:'GEOJSON',crs:'EPSG:4326',access:{type:'MOUNT',mountId:'fixtures',path:'rock.geojson'},
  mapping:{fields:{id:'ref'},rules:[{field:'type',equals:['crag'],class:'CLIFF'}]},rights:{licence:'Fixture',attribution:'Fixture',processingAllowed:true,offlineAllowed:true,redistributionAllowed:true}});

describe.skipIf(!existsSync(entry))('isolated dataset worker',()=>{
  const tasks=isolatedTasks({entry,seconds:60});
  it('inspects and ingests exactly as the in-process code does',async()=>{
    const dem=store('dem.tif',geotiff({width:40,height:30,origin:[440000,4372000],pixel:[2,2],epsg:25830,noData:-9999,unitType:'m'}));
    const cloud=store('tile.las',las({epsg:25830,verticalUnit:9001,points:Array.from({length:600},(_,index)=>({x:440000+index%30,y:4372000+index/30,z:600,class:index%3?1:2}))}));
    for(const files of [[dem],[cloud],[rock]]){
      const task={files,systems:[],region:SPAIN};
      expect(await tasks.inspect(task)).toEqual(await inProcessTasks.inspect(task));
    }
    const collect=async(runner:typeof tasks)=>{const features:CatalogueFeature[]=[],batches:number[]=[];
      const summary=await runner.ingest({files:[rock],declaration,systems:[],region:SPAIN,limit:5000},async batch=>{batches.push(batch.length);features.push(...batch);});return {summary,features,batches};};
    const isolated=await collect(tasks),direct=await collect(inProcessTasks);
    expect(isolated).toEqual(direct);
    expect(isolated.summary).toMatchObject({read:1200,kept:1200,classes:{CLIFF:600,CONTEXT:600}});expect(isolated.batches).toEqual([500,500,200]);
  });
  it('reports what is wrong with a file in words, and nothing else',async()=>{
    await expect(tasks.inspect({files:[store('bad.tif','not a raster')],systems:[],region:SPAIN})).rejects.toMatchObject({code:'not_this_format',message:'bad.tif is not a TIFF file'});
    await expect(tasks.inspect({files:[store('bad.geojson','{nope')],systems:[],region:SPAIN})).rejects.toMatchObject({code:'not_this_format'});
    await expect(tasks.ingest({files:[rock],declaration,systems:[],region:SPAIN,limit:100},async()=>undefined)).rejects.toMatchObject({code:'too_large'});
  });
  it('refuses a link in place of a file, and its process can read nothing else and write nothing',async()=>{
    const secret=join(work,'secret.geojson');
    writeFileSync(secret,JSON.stringify({type:'FeatureCollection',features:[{type:'Feature',properties:{secret:'yes'},geometry:{type:'Point',coordinates:[-3.5,39.5]}}]}));
    // The service hands over the real path of a confined file; a link there means the file was swapped afterwards.
    const link=join(work,'link.geojson');symlinkSync(secret,link);
    await expect(tasks.inspect({files:[{name:'link.geojson',path:link}],systems:[],region:SPAIN})).rejects.toMatchObject({code:'invalid',message:'The dataset could not be read'});
    expect((await tasks.inspect({files:[{name:'secret.geojson',path:secret}],systems:[],region:SPAIN})).inspection.structure.layers[0]!.features).toBe(1);
    // The worker's own code never tries to read another file or to write; the same process restrictions are checked directly.
    const probe=join(work,'probe.mjs');
    writeFileSync(probe,`import {readFileSync,writeFileSync} from 'node:fs';import {spawnSync} from 'node:child_process';
      const attempt=work=>{try{work();return 'ALLOWED';}catch(error){return error.code;}};
      console.log(JSON.stringify({given:attempt(()=>readFileSync(${JSON.stringify(rock.path)})),other:attempt(()=>readFileSync(${JSON.stringify(secret)})),
        write:attempt(()=>writeFileSync(${JSON.stringify(join(work,'written'))},'x')),spawn:attempt(()=>{const out=spawnSync('true');if(out.error)throw out.error;}),environment:Object.keys(process.env).length}));`);
    const {spawnSync}=await import('node:child_process');
    const out=spawnSync(process.execPath,['--experimental-permission','--allow-fs-read='+probe,'--allow-fs-read='+rock.path,'--disable-warning=ExperimentalWarning',probe],{env:{},encoding:'utf8'});
    expect(JSON.parse(out.stdout)).toEqual({given:'ALLOWED',other:'ERR_ACCESS_DENIED',write:'ERR_ACCESS_DENIED',spawn:'ERR_ACCESS_DENIED',environment:0});
    expect(existsSync(join(work,'written'))).toBe(false);
  });
  it('opens a GeoPackage read-only inside its restrictions',async()=>{
    const path=join(work,'features.gpkg');
    geopackage(path,[{name:'tors',type:'POINT',srid:3112,columns:{label:'TEXT'},rows:[{geometry:{point:[1100000,-4700000]},values:{label:'Tor A'}}]}]);
    const task={files:[{name:'features.gpkg',path}],systems:[],region:[146,-42.5,147,-41.5] as [number,number,number,number]};
    const isolated=await tasks.inspect(task);
    expect(isolated).toEqual(await inProcessTasks.inspect(task));expect(isolated.inspection.structure.layers[0]).toMatchObject({name:'tors',features:1});
  });
  it('is stopped at its deadline',async()=>{
    const slow=isolatedTasks({entry,seconds:0.001});
    await expect(slow.inspect({files:[rock],systems:[],region:SPAIN})).rejects.toMatchObject({code:'invalid',message:/took too long/u});
  });
  it('runs one reader at a time and gives the turn on, also after a reader was stopped',async()=>{
    const events:string[]=[];
    const ingest=(id:number)=>{let first=true;return tasks.ingest({files:[rock],declaration,systems:[],region:SPAIN,limit:5000},async()=>{if(first)events.push('reads:'+id);first=false;}).then(()=>{events.push('done:'+id);});};
    await Promise.all([ingest(0),ingest(1),ingest(2)]);
    expect(events).toEqual(['reads:0','done:0','reads:1','done:1','reads:2','done:2']);
    // With two turns, the first reader can wait for the second to begin: with one turn this would never finish.
    const two=isolatedTasks({entry,seconds:60,concurrent:2});let secondReads=()=>{};const second=new Promise<void>(done=>{secondReads=done;});
    const task={files:[rock],declaration,systems:[],region:SPAIN,limit:5000};
    await Promise.all([two.ingest(task,async()=>{await second;}),two.ingest(task,async()=>{secondReads();})]);
    // A reader that is killed at its deadline still hands its turn to the next.
    const slow=isolatedTasks({entry,seconds:0.001}),outcomes=await Promise.allSettled([slow.inspect({files:[rock],systems:[],region:SPAIN}),slow.inspect({files:[rock],systems:[],region:SPAIN})]);
    expect(outcomes.map(outcome=>outcome.status)).toEqual(['rejected','rejected']);
  });
  it('hashes files by streaming them',async()=>{
    const {createHash}=await import('node:crypto');
    expect(await hashFile(rock.path)).toEqual({byteSize:readFileSync(rock.path).byteLength,sha256:createHash('sha256').update(readFileSync(rock.path)).digest('hex')});
    void text;
  });
});
