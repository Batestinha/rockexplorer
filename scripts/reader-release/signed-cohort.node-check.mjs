import assert from 'node:assert/strict';
import test from 'node:test';
import {planReaderRelease,verifyBrowserQualification} from './signed-cohort.mjs';

const roles={
  'rockdb-api':'ROCKDB_API_IMAGE','rockdb-web':'ROCKDB_WEB_IMAGE','rockdb-operator':'ROCKDB_OPERATOR_IMAGE',
  'rockdev-api':'ROCKDEV_API_IMAGE','rockdev-web':'ROCKDEV_WEB_IMAGE','rockdev-drawpile-revision':'ROCKDEV_DRAWPILE_EXPORT_WORKER_IMAGE',
};
const image=(role,digit)=>`169.254.74.1:5055/topomare/fixture-${role}@sha256:${digit.repeat(64)}`;
const record=(name,selected)=>({
  name, enabled:true, source:{commit:'1'.repeat(40),tree:'2'.repeat(40)},
  compose:{files:['compose.yaml'],profiles:['core']},securityOverlay:'security.yaml',configurationSchemaSha256:'2'.repeat(64),
  images:[...selected,{name:'UNRELATED_IMAGE',reference:image(name,'c'),digest:'sha256:'+'c'.repeat(64)}],
});

function fixture(mutate=()=>{}) {
  const sources={rockdb:{commit:'3'.repeat(40),tree:'4'.repeat(40)},rockdev:{commit:'5'.repeat(40),tree:'6'.repeat(40)}};
  const handoff={format:'rocksuite.signed-reader-candidate.v1',sources,
    before:Object.fromEntries(Object.keys(roles).map(role=>[role,image(role,'a')])),
    after:Object.fromEntries(Object.keys(roles).map(role=>[role,image(role,'b')]))};
  const prior={releaseSetId:'retained',services:['platform','rockdb','rockdev','rockexplorer','rockingest','wabp'].map(app=>{
    return record(app,Object.entries(roles).filter(([role])=>role.startsWith(app+'-')).map(([role,name])=>({
      name,reference:handoff.before[role],digest:'sha256:'+'a'.repeat(64),
    })));
  })};
  const calls=[];
  const stock={
    canonicalJson:JSON.stringify,
    validateReleaseSet:(candidate)=>calls.push(['validate',candidate.releaseSetId]),
    assertActivationScope:(old,_,services)=>{assert.equal(old,prior); assert.deepEqual(services,['rockdb','rockdev']); calls.push(['scope']);},
    async buildServiceReleaseSet({previous,input}) {
      assert.equal(previous,prior);
      calls.push(['plan',input.service,input.images.length]);
      const old=previous.services.find(item=>item.name===input.service);
      const next={...old,source:input.source,images:old.images.map(item=>input.images.find(update=>update.name===item.name)??item)};
      mutate(next);
      return {...previous,services:previous.services.map(item=>item.name===input.service?next:item)};
    },
  };
  return {calls,opts:{prior,profile:{},handoff,id:'qualified-readers',createdAt:'2026-12-05T00:00:00.000Z',sourcesRoot:'/approved',stock}};
}

test('constructs both reader entries from the same signed baseline while preserving all peers',async()=>{
  const {opts,calls}=fixture(), result=await planReaderRelease(opts);
  assert.deepEqual(calls,[['plan','rockdb',3],['plan','rockdev',3],['validate','qualified-readers'],['scope']]);
  assert.deepEqual(result.services.filter(entry=>!['rockdb','rockdev'].includes(entry.name)),
    opts.prior.services.filter(entry=>!['rockdb','rockdev'].includes(entry.name)));
  for (const app of ['rockdb','rockdev']) {
    const next=result.services.find(entry=>entry.name===app);
    assert.deepEqual(next.source,opts.handoff.sources[app]);
    assert.deepEqual(next.images.filter(item=>item.name!=='UNRELATED_IMAGE').map(item=>item.reference),
      Object.entries(opts.handoff.after).filter(([role])=>role.startsWith(app+'-')).map(([,reference])=>reference));
  }
});

test('rejects missing operator, replaced base, changed layout and unselected image drift',async()=>{
  const missing=fixture();
  delete missing.opts.handoff.after['rockdb-operator'];
  await assert.rejects(planReaderRelease(missing.opts),/Unexpected object fields/);
  const stale=fixture();
  stale.opts.handoff.before['rockdb-api']=image('rockdb-api','f');
  await assert.rejects(planReaderRelease(stale.opts),/Active image differs/);
  await assert.rejects(planReaderRelease(fixture(service=>{service.compose={files:['elsewhere'],profiles:['core']};}).opts),
    /Application host layout changed/);
  await assert.rejects(planReaderRelease(fixture(service=>{service.images.at(-1).reference=image('unrelated','f');}).opts),
    /An unselected role image changed/);
});

test('signing reopens the exact marked-only 2.14 or independent two-report 2.15 receipt and refuses crossed or missing proof',async()=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const root=await mkdtemp(join(tmpdir(),'signed-browser-check-'));
  const raw=object=>Buffer.from(JSON.stringify(object));
  const artifact=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  const controls={
    markedRecord:{cliffPin:true,markedPlacement:true,hiddenLegacy:true,verifiedPhoto:true,routePin:false},
    pendingAssessments:{verifiedPhoto:true,guideMapsPending:true,independentGuideMaps:true,parking:true,cliffPin:false,routePin:false,adjacentLocationPending:false},
  };
  const report=key=>raw({fixtureErrors:[],cases:['rockdb','rockdev'].flatMap(app=>['desktop','mobile'].map(view=>({
    name:'chromium-'+app+'-'+view,passed:true,[key]:controls[key],
  })))});
  const marked=report('markedRecord'),pending=report('pendingAssessments');
  const markedPath='browser/report.json',pendingPath='pending-source-browser/report.json';
  const sources=fixture().opts.handoff.sources,packageSha256='1'.repeat(64);
  try{
    await mkdir(join(root,'browser'));await mkdir(join(root,'pending-source-browser'));
    for(const version of ['2.14.0','2.15.1']){
      const receipt={format:'rocksuite.reader-release.v1',sources,
        pins:{rockdb:{version,sha256:packageSha256},rockdev:{version,sha256:packageSha256}},browser:artifact(marked)};
      if(version==='2.15.1')receipt.pendingSourceAssessmentBrowser=artifact(pending);
      const seal=async()=>{
        const data=raw(receipt),path=join(root,'receipt.json');
        await writeFile(path,data);
        return {receipt:path,receiptSha256:artifact(data).sha256,packageVersion:version,packageSha256,
          reports:{[markedPath]:receipt.browser,...(receipt.pendingSourceAssessmentBrowser?{[pendingPath]:receipt.pendingSourceAssessmentBrowser}:{})}};
      };
      await writeFile(join(root,markedPath),marked);await writeFile(join(root,pendingPath),pending);
      const proof=await seal();
      assert.deepEqual(await verifyBrowserQualification(proof,{sources,packageSha256}),proof);
      await assert.rejects(verifyBrowserQualification(null,{sources,packageSha256}),/Missing browser qualification/);
      await assert.rejects(verifyBrowserQualification(proof,{sources:{},packageSha256}),/Hosted source identity/);
      if(version==='2.15.1'){
        await rm(join(root,pendingPath));
        await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}));
        await writeFile(join(root,pendingPath),marked);
        await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}),/SHA-256 differs/);
        receipt.browser=artifact(pending);receipt.pendingSourceAssessmentBrowser=artifact(marked);
        await writeFile(join(root,markedPath),pending);
        await assert.rejects(verifyBrowserQualification(await seal(),{sources,packageSha256}),/wrong or missing independent controls/);
        receipt.browser=artifact(marked);delete receipt.pendingSourceAssessmentBrowser;
        await assert.rejects(verifyBrowserQualification(await seal(),{sources,packageSha256}),/Missing independent pending-source browser receipt/);
      }
    }
  }finally{await rm(root,{recursive:true,force:true});}
});

test('2.15.2 signed workflow requires sealed grade and positioned map controls',async()=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const root=await mkdtemp(join(tmpdir(),'signed-grade-check-'));
  const raw=object=>Buffer.from(JSON.stringify(object));
  const artifact=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  const sources=fixture().opts.handoff.sources,packageSha256='1'.repeat(64),version='2.15.2';
  const paths=['browser/report.json','pending-source-browser/report.json','marked-grade-browser/report.json'];
  const keys=['browser','pendingSourceAssessmentBrowser','markedGradeBrowser'];
  try{
    for(const path of paths)await mkdir(join(root,path.split('/')[0]));
    for(const mode of ['correct','missing-grade','missing-map','bad-map','bad-editor','crossed','omitted']){
      const reports=paths.map((_,i)=>({fixtureErrors:[],cases:['rockdb','rockdev'].flatMap(app=>['desktop','mobile'].map(view=>{
        const result={name:'chromium-'+app+'-'+view,passed:true};
        if(i===0)result.markedRecord={cliffPin:true,markedPlacement:true,hiddenLegacy:true,verifiedPhoto:true,routePin:false};
        if(i===1)result.pendingAssessments={verifiedPhoto:true,guideMapsPending:true,independentGuideMaps:true,parking:true,cliffPin:false,routePin:false,adjacentLocationPending:false,mapControl:{finalPointInViewport:true,exactKnownPoint:true,initialPointInViewport:false,centeredToIndependentPoint:true,observations:2,viewport:{width:100,height:200}}};
        if(i===2)result.markedGrades={gradeRead:true,gradeReason:true,sourceConversion:true,markedPitch:true,verifiedSibling:true,independentCommunity:true,markedSourceBaseline:true,cliffPin:true,routePin:false,editor:app==='rockdev'?true:'not_applicable'};
        return result;
      }))}));
      if(mode==='bad-editor')reports[2].cases[0].markedGrades.editor=true;
      if(mode==='bad-map')reports[1].cases[0].pendingAssessments.mapControl.observations=0;
      if(mode==='missing-map')delete reports[1].cases[0].pendingAssessments.mapControl;
      if(mode==='crossed')[reports[1],reports[2]]=[reports[2],reports[1]];
      const receipt={format:'rocksuite.reader-release.v1',sources,pins:{rockdb:{version,sha256:packageSha256},rockdev:{version,sha256:packageSha256}}};
      for(const [i,path] of paths.entries()){
        const bytes=raw(reports[i]);receipt[keys[i]]=artifact(bytes);await writeFile(join(root,path),bytes);
      }
      if(mode==='missing-grade')delete receipt.markedGradeBrowser;
      if(mode==='omitted')await rm(join(root,paths[2]));
      const data=raw(receipt),path=join(root,'receipt.json');await writeFile(path,data);
      const proof={receipt:path,receiptSha256:artifact(data).sha256,packageVersion:version,packageSha256,
        reports:Object.fromEntries(paths.map((p,i)=>[p,receipt[keys[i]]]).filter(([,v])=>v))};
      if(mode==='correct'){
        assert.deepEqual(await verifyBrowserQualification(proof,{sources,packageSha256}),proof);
        await writeFile(join(root,paths[2]),raw(reports[0]));
        await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}),/SHA-256 differs/);
      } else await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}));
    }
  } finally{await rm(root,{recursive:true,force:true});}
});

test('2.15.3 signed workflow requires independent documentary controls',async()=>{
  const {mkdtemp,mkdir,writeFile,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createHash}=await import('node:crypto');
  const root=await mkdtemp(join(tmpdir(),'signed-grade-check-'));
  const raw=object=>Buffer.from(JSON.stringify(object));
  const artifact=bytes=>({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
  const sources=fixture().opts.handoff.sources,packageSha256='1'.repeat(64),version='2.15.3';
  const paths=['browser/report.json','pending-source-browser/report.json','marked-grade-browser/report.json','documentary-photo-browser/report.json'];
  const keys=['browser','pendingSourceAssessmentBrowser','markedGradeBrowser','documentaryPhotoBrowser'];
  try{
    for(const path of paths)await mkdir(join(root,path.split('/')[0]));
    for(const mode of ['correct','missing-documentary','missing-credit','wrong-photo','crossed','omitted']){
      const reports=paths.map((_,i)=>({fixtureErrors:[],cases:['rockdb','rockdev'].flatMap(app=>['desktop','mobile'].map(view=>{
        const result={name:'chromium-'+app+'-'+view,passed:true};
        if(i===0)result.markedRecord={cliffPin:true,markedPlacement:true,hiddenLegacy:true,verifiedPhoto:true,routePin:false};
        if(i===1)result.pendingAssessments={verifiedPhoto:true,guideMapsPending:true,independentGuideMaps:true,parking:true,cliffPin:false,routePin:false,adjacentLocationPending:false,mapControl:{finalPointInViewport:true,exactKnownPoint:true,initialPointInViewport:false,centeredToIndependentPoint:true,observations:2,viewport:{width:100,height:200}}};
        if(i===2)result.markedGrades={gradeRead:true,gradeReason:true,sourceConversion:true,markedPitch:true,verifiedSibling:true,independentCommunity:true,markedSourceBaseline:true,cliffPin:true,routePin:false,editor:app==='rockdev'?true:'not_applicable'};
        if(i===3)result.documentary={documentaryPhoto:'40000000-0000-4000-8000-000000000074',documentarySha256:'1'.repeat(64),documentaryLabel:true,credit:true,accessible:true,noTopoLegend:true,noTopoAction:true,noDocumentaryPending:true,climbLinePending:true,verifiedOtherView:true,withholdsStale:true,noCliffInheritance:true,legacyWithoutFlag:true,legacyPendingUnchanged:true};
        return result;
      }))}));
      if(mode==='missing-credit')delete reports[3].cases[0].documentary.credit;
      if(mode==='wrong-photo')reports[3].cases[0].documentary.documentaryPhoto='unknown';
      
      if(mode==='crossed')[reports[1],reports[3]]=[reports[3],reports[1]];
      const receipt={format:'rocksuite.reader-release.v1',sources,pins:{rockdb:{version,sha256:packageSha256},rockdev:{version,sha256:packageSha256}}};
      for(const [i,path] of paths.entries()){
        const bytes=raw(reports[i]);receipt[keys[i]]=artifact(bytes);await writeFile(join(root,path),bytes);
      }
      if(mode==='missing-documentary')delete receipt.documentaryPhotoBrowser;
      if(mode==='omitted')await rm(join(root,paths[3]));
      const data=raw(receipt),path=join(root,'receipt.json');await writeFile(path,data);
      const proof={receipt:path,receiptSha256:artifact(data).sha256,packageVersion:version,packageSha256,
        reports:Object.fromEntries(paths.map((p,i)=>[p,receipt[keys[i]]]).filter(([,v])=>v))};
      if(mode==='correct'){
        assert.deepEqual(await verifyBrowserQualification(proof,{sources,packageSha256}),proof);
        await writeFile(join(root,paths[3]),raw(reports[0]));
        await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}),/SHA-256 differs/);
      } else await assert.rejects(verifyBrowserQualification(proof,{sources,packageSha256}));
    }
  } finally{await rm(root,{recursive:true,force:true});}
});
