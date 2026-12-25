// The two things done with bytes an administrator supplied: inspecting a source and reading its features. Both run
// inside the isolated worker; the service itself never parses a dataset.
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {CoordinateSystem,DatasetDeclaration,DatasetFormat,DatasetInspection} from '@topomare/geography-contracts';
import {fileSource,InspectionError} from './byte-source.js';
import {ingestFeatures,type CatalogueFeature,type IngestSummary} from './ingest.js';
import {inspectWithFootprints,type Footprint} from './inspect.js';
import {elevationWindow,openAsciiGrid,openGeoTiff,type ElevationWindowRequest} from './read-raster.js';

type Box=[number,number,number,number];
export interface StoredFile{name:string;/** An absolute path the service has already confined to an upload or a mount. */path:string}
export interface InspectTask{kind:'inspect';files:StoredFile[];format?:DatasetFormat;systems:CoordinateSystem[];region:Box}
export interface IngestTask{kind:'ingest';files:StoredFile[];declaration:DatasetDeclaration;systems:CoordinateSystem[];region:Box;limit:number;sample?:number}
/** One processing cell's elevation: the rasters that cover it, and the window wanted on the region's grid. */
export interface ElevationTask{kind:'elevation';files:StoredFile[];request:ElevationWindowRequest}
export interface ElevationResult{width:number;height:number;valid:number;/** Little-endian 32-bit floats, base64. */values:string}
export interface InspectResult{inspection:DatasetInspection;footprints:Footprint[]}
export interface DatasetTasks{
  inspect(task:Omit<InspectTask,'kind'>):Promise<InspectResult>;
  ingest(task:Omit<IngestTask,'kind'>,sink:(features:CatalogueFeature[])=>Promise<void>):Promise<IngestSummary>;
  elevation(task:Omit<ElevationTask,'kind'>):Promise<ElevationResult>;
}

async function opened<T>(files:readonly StoredFile[],work:(sources:Awaited<ReturnType<typeof fileSource>>[])=>Promise<T>){
  const sources:(Awaited<ReturnType<typeof fileSource>>&{path:string})[]=[];
  try{
    for(const file of files)sources.push(Object.assign(await fileSource(file.path,file.name),{path:file.path}));
    return await work(sources);
  }finally{await Promise.all(sources.map(source=>source.close().catch(()=>undefined)));}
}
export const runInspect=(task:Omit<InspectTask,'kind'>):Promise<InspectResult>=>
  opened(task.files,sources=>inspectWithFootprints(sources,{systems:task.systems,region:task.region},task.format));
export async function runIngest(task:Omit<IngestTask,'kind'>,sink:(features:CatalogueFeature[])=>Promise<void>):Promise<IngestSummary>{
  let batch:CatalogueFeature[]=[];
  const summary=await opened(task.files,sources=>ingestFeatures(task.declaration,sources,{systems:task.systems,region:task.region,limit:task.limit,
    ...(task.sample===undefined?{}:{sample:task.sample}),sink:async feature=>{batch.push(feature);if(batch.length>=500){const full=batch;batch=[];await sink(full);}}}));
  if(batch.length)await sink(batch);
  return summary;
}
export const runElevation=(task:Omit<ElevationTask,'kind'>):Promise<ElevationResult>=>opened(task.files,async sources=>{
  const rasters=[];
  for(const source of sources)rasters.push(/\.(asc|grd)$/iu.test(source.name)?await openAsciiGrid(source):await openGeoTiff(source));
  const window=await elevationWindow(rasters,task.request),bytes=Buffer.alloc(window.values.length*4);
  for(let index=0;index<window.values.length;index++)bytes.writeFloatLE(window.values[index]!,index*4);
  return {width:window.width,height:window.height,valid:window.valid,values:bytes.toString('base64')};
});
/** The same work in the service's own process. For tests and tools; the service uses the isolated worker. */
export const inProcessTasks:DatasetTasks={inspect:runInspect,ingest:runIngest,elevation:runElevation};

export async function hashFile(path:string):Promise<{byteSize:number;sha256:string}>{
  const hash=createHash('sha256');let byteSize=0;
  for await(const chunk of createReadStream(path)){hash.update(chunk as Buffer);byteSize+=(chunk as Buffer).byteLength;}
  return {byteSize,sha256:hash.digest('hex')};
}

/**
 * Run each task in its own short-lived process. The process may read only the files it was given and the service's
 * code, may write nothing, starts no processes of its own, has none of the service's environment (no database
 * address, no credentials), and has a memory ceiling and a deadline.
 */
export function isolatedTasks(options:{entry?:string;memoryMegabytes?:number;seconds?:number;/** How many readers may run at once; the rest wait their turn. */concurrent?:number}={}):DatasetTasks{
  const entry=options.entry??resolve(dirname(fileURLToPath(import.meta.url)),'worker.js'),code=resolve(dirname(entry),'../../../..');
  // Readers share the service's memory limit, so only a bounded number run together.
  let free=Math.max(1,options.concurrent??1);const waiting:(()=>void)[]=[];
  const admitted=async<T>(work:()=>Promise<T>):Promise<T>=>{
    if(free>0)free--;else await new Promise<void>(turn=>waiting.push(turn));
    try{return await work();}finally{const next=waiting.shift();if(next)next();else free++;}
  };
  const run=<T>(task:InspectTask|IngestTask|ElevationTask,each:(features:CatalogueFeature[])=>Promise<void>)=>admitted(()=>read<T>(task,each));
  async function read<T>(task:InspectTask|IngestTask|ElevationTask,each:(features:CatalogueFeature[])=>Promise<void>):Promise<T>{
    const child=spawn(process.execPath,['--experimental-permission','--allow-fs-read='+code,...task.files.map(file=>'--allow-fs-read='+file.path),
      '--max-old-space-size='+(options.memoryMegabytes??1536),'--disable-warning=ExperimentalWarning',entry],{env:{},stdio:['pipe','pipe','pipe'],windowsHide:true});
    const deadline=setTimeout(()=>child.kill('SIGKILL'),(options.seconds??900)*1000);
    let failure='';child.stderr.on('data',(chunk:Buffer)=>{if(failure.length<4000)failure+=chunk.toString('utf8');});
    // The worker may have gone before it read its task; its exit is what reports that.
    child.stdin.on('error',()=>undefined);
    child.stdin.end(JSON.stringify(task));
    const exited=new Promise<number|null>(done=>child.once('close',code=>done(code)));
    let result:T|undefined,error:{code:InspectionError['code'];message:string}|undefined;
    try{
      for await(const line of createInterface({input:child.stdout,crlfDelay:Infinity})){
        if(!line)continue;
        const message=JSON.parse(line) as {features?:CatalogueFeature[];result?:T;error?:{code:InspectionError['code'];message:string}};
        if(message.features)await each(message.features);else if(message.result!==undefined)result=message.result;else if(message.error)error=message.error;
      }
    }catch(reason){child.kill('SIGKILL');await exited;throw reason;}
    finally{clearTimeout(deadline);}
    const status=await exited;
    if(error)throw new InspectionError(error.code,error.message);
    if(status!==0||result===undefined)throw new InspectionError('invalid',status===null?'Reading this dataset took too long or too much memory and was stopped':'The dataset could not be read');
    return result;
  }
  return {inspect:task=>run<InspectResult>({kind:'inspect',...task},async()=>undefined),ingest:(task,sink)=>run<IngestSummary>({kind:'ingest',...task},sink),
    elevation:task=>run<ElevationResult>({kind:'elevation',...task},async()=>undefined)};
}
