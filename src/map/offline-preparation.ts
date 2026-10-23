import {explorerHasUsefulMap} from './performance.js';
/** The first useful map gets priority over optional shell preparation. A list
 * or login entry still installs its core shell after the initial quiet period. */
export function afterExplorerReady(action:()=>void){
  let done=false,timer:ReturnType<typeof setTimeout>;
  const run=()=>{if(done)return;done=true;clearTimeout(timer);window.removeEventListener('rockexplorer:first-useful-map',run);action();};
  window.addEventListener('rockexplorer:first-useful-map',run);
  timer=setTimeout(run,document.querySelector('canvas.maplibregl-canvas')?15000:8000);
  if(explorerHasUsefulMap())queueMicrotask(run);
  return ()=>{done=true;clearTimeout(timer);window.removeEventListener('rockexplorer:first-useful-map',run);};
}
let tracked=false;
export function prepareShellInBackground(registration:ServiceWorkerRegistration){
  const start=()=>{
    const worker=registration.active;if(!worker)return;
    // Leave the selected map layers and first interactions a quiet window.
    worker.postMessage({type:'ROCKEXPLORER_SHELL_BUSY',milliseconds:5000});
    worker.postMessage({type:'ROCKEXPLORER_PREPARE_SHELL'});
  };
  if(registration.active)afterExplorerReady(start);
  else void navigator.serviceWorker.ready.then(()=>afterExplorerReady(start));
  if(tracked)return;tracked=true;let last=0;
  const busy=(event:Event)=>{
    if(event instanceof PointerEvent&&event.type==='pointermove'&&!event.buttons)return;
    if(Date.now()-last<200)return;last=Date.now();navigator.serviceWorker.controller?.postMessage({type:'ROCKEXPLORER_SHELL_BUSY',milliseconds:1200});
  };
  for(const event of ['pointerdown','pointermove','wheel','keydown'])window.addEventListener(event,busy,{passive:true});
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)navigator.serviceWorker.controller?.postMessage({type:'ROCKEXPLORER_SHELL_BUSY',milliseconds:30000});
    else start();
  });
}
/** Explicit downloads cannot claim offline readiness until every public
 * workflow dependency of this pinned release has actually been cached. */
export async function ensureOfflineShell(registration:ServiceWorkerRegistration){
  const worker=registration.active??(await navigator.serviceWorker.ready).active;
  if(!worker)throw Error('Offline application is unavailable');
  await new Promise<void>((resolve,reject)=>{
    const channel=new MessageChannel(),timer=setTimeout(()=>{channel.port1.close();reject(Error('Offline application preparation timed out'));},300000);
    channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();event.data?.ready===true?resolve():reject(Error('Offline application preparation failed'));};
    worker.postMessage({type:'ROCKEXPLORER_PREPARE_SHELL',explicit:true},[channel.port2]);
  });
}
