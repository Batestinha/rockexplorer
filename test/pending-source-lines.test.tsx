import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {PublishedTopos,topoMediaWithoutPendingLines} from '../src/PublishedTopos.js';
import {climbPendingLines,climbLinePendingReason} from '../src/climbing/line-presentation.js';
import {TopoPreparationSchema} from '../src/climbing/ingestion-preparation.js';
import {TopoPublicationV2Schema} from '../src/climbing/topo-publication.js';
import type {PublishedMedia} from '../src/climbing/media-views.js';

const rawHash='a'.repeat(64),projected='b'.repeat(64),verifiedHash='c'.repeat(64);
const uuid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function published(id:string,originalSha256:string,sha256:string,n:number):PublishedMedia{
  const preparation=TopoPreparationSchema.parse({schemaVersion:1,owner:'ROCKINGEST',recipe:'topo-cleanup-v1',
    sourceId:uuid(n),sourceDocumentId:uuid(1),originalSha256,outputSha256:String(n).repeat(64),sourcePages:[n],
    cleanupId:uuid(n+10),verificationId:uuid(n+20),outcome:'CLEANED',reason:'Verified cleanup',lineMatchingSha256:'0'.repeat(64)});
  const publication=TopoPublicationV2Schema.parse({contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',
    viewId:id,revisionId:id+'-revision',originalSha256,photoSha256:preparation.outputSha256,imageSha256:sha256,
    preparationEvidenceId:preparation.verificationId,verificationEvidenceId:id+'-review',expectedClimbIds:['route'],
    routes:[{climbId:'route',kind:'ROUTE',number:1,color:'#ff00e3',start:[40,20],inkPixels:8,labelDrawn:true}]});
  return {id,sha256,kind:'TOPO',status:'READY',revisionId:publication.revisionId,preparation,publication};
}
const unsafe=published('burned-ink',projected,'d'.repeat(64),2),verified=published('verified-ink',verifiedHash,'e'.repeat(64),3);
const raw={id:'source',kind:'PHOTO',sha256:projected,status:'READY'};
const details={processing:[{key:'pending',element:'line',status:'PENDING',reason:'The source marks this line as pending',
  source:{sourceDocumentId:'document',sourceSha256:'f'.repeat(64),evidenceIds:['line-evidence'],originalPhotoSha256:rawHash,projectedPhotoSha256:projected}}],
  drawings:[]};

it('withholds stale ink for an identified source photo and keeps another verified view',()=>{
  const eligible=renderToStaticMarkup(<PublishedTopos name="Wall" media={[raw,unsafe,verified]} imageUrl={m=>'/media/'+m.id}/>);
  expect(eligible).toContain('/media/burned-ink');
  expect(eligible).toContain('/media/verified-ink');
  const pending=climbPendingLines(details);
  expect(topoMediaWithoutPendingLines([raw,unsafe,verified],new Map([['route',pending]]))).toEqual([raw,verified]);
  expect(topoMediaWithoutPendingLines([raw,unsafe,verified],new Map(),pending)).toEqual([raw,verified]);
  const html=renderToStaticMarkup(<PublishedTopos name="Wall" media={[raw,unsafe,verified]} pendingLines={pending} imageUrl={m=>'/media/'+m.id}/>);
  expect(html).toContain('/media/source');
  expect(html).toContain('/media/verified-ink');
  expect(html).not.toContain('/media/burned-ink');
  expect(html).toContain('The source marks this line as pending');
});
it('does not infer a line state from absent artwork or confuse pending with a failed process',()=>{
  expect(climbLinePendingReason({drawings:[]})).toBeUndefined();
  expect(climbLinePendingReason({processing:[{element:'line',status:'PENDING',reason:'unbound status'}]})).toBeUndefined();
  expect(climbLinePendingReason({processing:[{element:'line',status:'FAILED',reason:'read failed'}]})).toBeUndefined();
  expect(topoMediaWithoutPendingLines([raw,unsafe,verified],new Map(),[{reason:'Still awaiting source art'}])).toEqual([raw]);
});
