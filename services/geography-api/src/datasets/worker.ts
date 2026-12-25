// Entry point of the isolated dataset worker: one task in on standard input, lines of JSON out. See tasks.ts.
import {InspectionError} from './byte-source.js';
import {runElevation,runIngest,runInspect,type ElevationTask,type IngestTask,type InspectTask} from './tasks.js';

const write=(value:unknown)=>new Promise<void>((done,fail)=>process.stdout.write(JSON.stringify(value)+'\n',error=>error?fail(error):done()));
let input='';
process.stdin.setEncoding('utf8');
for await(const chunk of process.stdin){input+=chunk;if(input.length>8*1024*1024)break;}
try{
  const task=JSON.parse(input) as InspectTask|IngestTask|ElevationTask;
  if(task.kind==='inspect')await write({result:await runInspect(task)});
  else if(task.kind==='elevation')await write({result:await runElevation(task)});
  else if(task.kind==='ingest')await write({result:await runIngest(task,features=>write({features}))});
  else throw new InspectionError('invalid','Unknown task');
}catch(error){
  // Only the worker's own findings are reported in words; anything else is a refusal without detail.
  await write({error:error instanceof InspectionError?{code:error.code,message:error.message}
    :{code:'invalid',message:error instanceof SyntaxError?'The file is not valid for its format':'The dataset could not be read'}});
  process.exitCode=1;
}
