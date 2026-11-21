import {useCallback,useEffect,useRef,useState} from 'react';
import {Button,Empty,Popover,Progress,Typography} from 'antd';
import {z} from 'zod';
import {useExplorerLanguage} from './ExplorerProvider.js';

/* A mirror of the platform contract topomare.background-work.v1 (platform packages/contracts/src/background-work.ts and
 * hub-activity.ts). Rockexplorer never imports the platform package; a reply this mirror cannot read hides the chip. */
const Time=z.string().datetime({offset:true});
const ActivityStateSchema=z.enum(['running','waiting','retrying','blocked','paused','succeeded','failed','interrupted',
  'superseded','cancelled','progressed','deferred','skipped','expired','rolled_back','unknown']);
export const BackgroundTaskSchema=z.object({
  id:z.string().min(3).max(200),source:z.string().max(40),activity:z.string().min(1).max(80),executor:z.string().max(80).optional(),
  title:z.string().min(1).max(240),kind:z.enum(['member','automatic']),state:ActivityStateSchema,
  createdAt:Time,updatedAt:Time,startedAt:Time.nullable(),completedAt:Time.nullable(),heartbeatAt:Time.nullable(),
  stage:z.string().max(100).nullable(),
  progress:z.object({completed:z.number().nonnegative(),total:z.number().positive(),unit:z.enum(['steps','files','pages','bytes','cells'])}).nullable(),
  reason:z.string().max(128).nullable(),retryAt:Time.nullable(),attempts:z.number().int().nonnegative(),
  scanRequest:z.unknown().optional(),
  path:z.string().max(512).regex(/^\/(?!\/)[^\s\\]*$/u).nullable(),
});
export const BackgroundWorkSchema=z.object({
  schemaVersion:z.literal('topomare.background-work.v1'),observedAt:Time,
  interactive:z.object({state:z.enum(['interactive','idle','unknown']),since:Time.nullable(),backgroundCpuQuotaPercent:z.number().nonnegative().nullable()}),
  tasks:z.array(BackgroundTaskSchema).max(100),
  counts:z.object({running:z.number().int().nonnegative(),waiting:z.number().int().nonnegative(),attention:z.number().int().nonnegative()}),
});
export type BackgroundWork=z.infer<typeof BackgroundWorkSchema>;
export type BackgroundTask=z.infer<typeof BackgroundTaskSchema>;

/** Polling stays cheap: each poll ends in the applications' activity projections. */
const VISIBLE_MS=30_000,OPEN_MS=10_000,MAX_BACKOFF_MS=300_000;
/** One read per address at a time, shared by every chip and every remount (11-21: RockDB sent two reads 13-51 ms apart on
 * each page load as its header remounted the chip). A read started less than MIN_POLL_GAP_MS ago is reused, in flight or
 * finished; a later one reads again. Kept per fetch implementation, so each test's fetch has its own. */
export const MIN_POLL_GAP_MS=5_000;
export type BackgroundWorkReading={status:number;work?:BackgroundWork|undefined;unreadable?:boolean|undefined};
const readings=new WeakMap<typeof fetch,Map<string,{at:number;reading:Promise<BackgroundWorkReading>}>>();
export function readBackgroundWork(url:string,fetchImpl:typeof fetch,now=Date.now()):Promise<BackgroundWorkReading>{
  let byUrl=readings.get(fetchImpl);if(!byUrl){byUrl=new Map();readings.set(fetchImpl,byUrl);}
  const last=byUrl.get(url);if(last&&now-last.at<MIN_POLL_GAP_MS)return last.reading;
  const reading=(async():Promise<BackgroundWorkReading>=>{
    const reply=await fetchImpl(url,{credentials:'same-origin',headers:{accept:'application/json'}});
    if(reply.status===401||reply.status===403)return {status:reply.status,unreadable:false};
    if(!reply.ok)return {status:reply.status,unreadable:true};
    const parsed=BackgroundWorkSchema.safeParse(await reply.json());
    return parsed.success?{status:reply.status,work:parsed.data}:{status:reply.status,unreadable:true};
  })().catch(():BackgroundWorkReading=>({status:0,unreadable:true}));
  byUrl.set(url,{at:now,reading});return reading;
}
const ATTENTION=new Set(['failed','blocked','interrupted','expired','rolled_back']);
const WAITING=new Set(['waiting','retrying','paused','deferred']);

function ago(iso:string|null,now:number,t:(key:string,values?:Record<string,string|number>)=>string){
  if(!iso)return null;const minutes=Math.max(0,Math.round((now-Date.parse(iso))/60_000));
  if(minutes<1)return t('just now');if(minutes<60)return t('{count} min ago',{count:minutes});
  const hours=Math.round(minutes/60);return hours<48?t('{count} h ago',{count:hours}):t('{count} days ago',{count:Math.round(hours/24)});
}
const stateTone=(state:string)=>ATTENTION.has(state)?'attention':WAITING.has(state)?'waiting':state==='running'||state==='progressed'?'running':'done';

/** What the chip says about speed. "Held back" only while the host guard actually caps the background lane
 * (backgroundCpuQuotaPercent is set). Since 2026-11-10 that happens only while people use the apps AND the
 * apps are starving; presence alone no longer slows anything, so it is not reported as held back. Otherwise,
 * with work running and a readable guard, it runs at full speed. */
export function backgroundSpeed(work:Pick<BackgroundWork,'interactive'|'counts'>):'held'|'full'|null{
  if(work.interactive.backgroundCpuQuotaPercent!==null)return 'held';
  return work.counts.running>0&&work.interactive.state!=='unknown'?'full':null;
}
const SPEED_LABEL={held:'Held back so the apps stay responsive',full:'Running at full speed'} as const;

/** The application's background work, in its header: a chip with a dot, "Background · N running", and a popover with the
 * tasks grouped by activity. Hidden for people who may not see it (401/403) and when the reply cannot be read. */
export function BackgroundWorkChip({source,endpoint='/platform-api/v1/background-work',fetchImpl}:{
  source:'rockdev'|'catalog';endpoint?:string;fetchImpl?:typeof fetch;
}){
  const {t}=useExplorerLanguage();
  const [work,setWork]=useState<BackgroundWork|null>(null);const [hidden,setHidden]=useState(false);const [open,setOpen]=useState(false);
  const failures=useRef(0),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),openRef=useRef(false);
  openRef.current=open;
  const schedule=useCallback((poll:()=>void)=>{
    if(timer.current)clearTimeout(timer.current);
    if(typeof document!=='undefined'&&document.visibilityState==='hidden')return; // never in hidden tabs
    const base=openRef.current?OPEN_MS:VISIBLE_MS,wait=failures.current?Math.min(MAX_BACKOFF_MS,base*2**failures.current):base;
    timer.current=setTimeout(poll,wait);
  },[]);
  const poll=useCallback(async()=>{
    const reading=await readBackgroundWork(`${endpoint}?source=${encodeURIComponent(source)}`,fetchImpl??fetch);
    if(reading.status===401||reading.status===403){setHidden(true);return;}
    if(reading.work){failures.current=0;setHidden(false);setWork(reading.work);}else failures.current=Math.min(failures.current+1,8);
    schedule(()=>void poll());
  },[endpoint,fetchImpl,schedule,source]);
  useEffect(()=>{
    void poll();
    const visibility=()=>{if(document.visibilityState==='visible')void poll();else if(timer.current)clearTimeout(timer.current);};
    document.addEventListener('visibilitychange',visibility);
    return()=>{document.removeEventListener('visibilitychange',visibility);if(timer.current)clearTimeout(timer.current);};
  },[poll]);
  useEffect(()=>{if(open)void poll();},[open,poll]);
  if(hidden||!work)return null;
  const now=Date.now(),running=work.counts.running,speed=backgroundSpeed(work);
  const tone=work.counts.attention?'attention':running?'running':work.counts.waiting?'waiting':'idle';
  const groups=new Map<string,BackgroundTask[]>();for(const task of work.tasks)groups.set(task.activity,[...(groups.get(task.activity)??[]),task]);
  const content=<div className="rockexplorer-background-work" role="dialog" aria-label={t('Background work')}>
    {speed?<Typography.Text type="secondary">{t(SPEED_LABEL[speed])}</Typography.Text>:null}
    {!work.tasks.length?<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={running||work.counts.waiting?
      t('{running} running, {waiting} waiting',{running,waiting:work.counts.waiting}):t('No background work')}/>:
      [...groups].map(([activity,tasks])=><section key={activity} className="rockexplorer-background-group">
        <Typography.Text strong>{activity}</Typography.Text>
        {tasks.map(task=><div key={task.id} className="rockexplorer-background-task">
          <div className="rockexplorer-background-task-title">
            {task.path?<a href={task.path}>{task.title}</a>:<span>{task.title}</span>}
            <span className="rockexplorer-chip" data-tone={stateTone(task.state)}>{t(task.state.replace('_',' '))}</span></div>
          {task.stage?<Typography.Text type="secondary">{task.stage}</Typography.Text>:null}
          {task.progress?<Progress size="small" percent={Math.round(100*task.progress.completed/task.progress.total)}
            format={()=>`${task.progress!.completed}/${task.progress!.total} ${t(task.progress!.unit)}`}/>:null}
          {task.startedAt?<Typography.Text type="secondary">{t('Started {when}',{when:ago(task.startedAt,now,t)!})}</Typography.Text>:null}
        </div>)}
      </section>)}
  </div>;
  return <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen} content={content} title={t('Background work')}>
    <Button type="text" className="rockexplorer-background-button" aria-haspopup="dialog" aria-expanded={open}>
      <span className="rockexplorer-chip" data-tone={tone}><span className="rockexplorer-chip-dot" aria-hidden="true"/>
        {t('Background · {count} running',{count:running})}</span>
      {speed?<span className="rockexplorer-background-held" data-speed={speed}>{t(SPEED_LABEL[speed])}</span>:null}
    </Button>
  </Popover>;
}
