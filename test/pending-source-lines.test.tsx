import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {PublishedTopos,topoMediaWithoutPendingLines} from '../src/PublishedTopos.js';
import {climbPendingLines,climbLinePendingReason} from '../src/climbing/line-presentation.js';
import type {PublishedMedia} from '../src/climbing/media-views.js';

const rawHash='a'.repeat(64),projected='b'.repeat(64),verifiedHash='c'.repeat(64);
const published=(id:string,originalSha256:string,sha256:string):PublishedMedia=>({id,sha256,kind:'TOPO',status:'READY',
  publication:{originalSha256,expectedClimbIds:['route'],imageSha256:sha256} as NonNullable<PublishedMedia['publication']>});
const unsafe=published('burned-ink',projected,'d'.repeat(64)),verified=published('verified-ink',verifiedHash,'e'.repeat(64));
const raw={id:'source',kind:'PHOTO',sha256:projected,status:'READY'};
const details={processing:[{key:'pending',element:'line',status:'PENDING',reason:'The source marks this line as pending',
  source:{sourceDocumentId:'document',sourceSha256:'f'.repeat(64),evidenceIds:['line-evidence'],originalPhotoSha256:rawHash,projectedPhotoSha256:projected}}],
  drawings:[]};

it('withholds stale ink for an identified source photo and keeps another verified view',()=>{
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
