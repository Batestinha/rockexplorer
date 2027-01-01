import {randomUUID} from 'node:crypto';
import {expect,describe,it} from 'vitest';
import {ClimbRulesRefusal,isClimbComplete,sourceContextReference,validateCurrentClimbDelivery,type RockSuiteClimbDelivery} from '../src/climbing/climb-delivery.js';
import {ClimbingEditorBrowseIndex,ClimbingEditorBrowsePathPartSchema} from '../src/climbing/editor-browse.js';
import {ClimbingExplorerIndex,ClimbingExplorerItemSchema,recordViewNameProjection,setRecordViewNameVerification} from '../src/climbing/explorer.js';
import {ClimbingRecordSchema} from '../src/climbing/model.js';
import {RecordViewV2Schema} from '../src/climbing/record-view.js';
import {emptyRopedClimb,emptyRouteStructure} from '../src/climbing/roped-model.js';
import {pendingSourceLine,publishedMedia,remainingClimbProcessing} from '../src/climbing/published-media.js';
import {acceptReview,applyDeliveredClaim,confirmRecord,contribute,editRecord,markedReviewUpdateIssue,newHumanRecord,newSourceRecord,
  type Contribution} from '../src/climbing/record-state.js';
import {recordUnlocated,recordUnlocatedLocally} from '../src/climbing/unlocated.js';
import {emptySourceFields} from '../services/climbing-api/src/source-record.js';
import {preparedDelivery} from './fixtures/climb-delivery.js';

const digest='f'.repeat(64),since='2026-12-05T00:40:00.000Z';
const primary=(p:RockSuiteClimbDelivery)=>p.records.find(row=>row.id===p.climbId)!;
const rock=(p:RockSuiteClimbDelivery)=>p.records.find(row=>row.id===primary(p).fields.climb!.rockId)!;
const refused=(p:unknown,reason:string)=>expect(()=>validateCurrentClimbDelivery(p)).toThrow(new ClimbRulesRefusal(reason));

function pendingLine(p=preparedDelivery()){
  p.assembly.rulesVersion=8;
  const climb=primary(p);
  climb.fields.climb!.drawings=[];
  climb.fields.climb!.processing=[{key:'pending-source-line',element:'line',status:'PENDING',reason:'Printed fork still needs checking',
    source:{sourceDocumentId:p.sourceDocumentId,sourceSha256:p.sourceSha256,evidenceIds:climb.evidenceIds}}];
  return p;
}

function uncertainCliff(p=pendingLine()){
  const climb=primary(p),wall=rock(p);
  p.assembly={...p.assembly,rulesVersion:8,humanReview:'REQUIRED',publication:'MARKED_PENDING'};
  const evidence=climb.evidenceIds[0]!;
  climb.fields.kind='ROUTE';
  climb.fields.spatial=emptySourceFields('ROUTE','').spatial;
  climb.fields.roped=emptyRopedClimb();
  climb.fields.route=emptyRouteStructure();
  wall.fields.kind='CLIFF';
  wall.fields.spatial=emptySourceFields('CLIFF','').spatial;
  wall.evidenceIds.push(evidence);
  climb.unverified=[{field:'climb',key:'rockId',reason:'DOUBTFUL',note:'Photographed wall plausible',evidenceIds:[evidence]}];
  return p;
}

function contribution(p:RockSuiteClimbDelivery,r=primary(p)):Contribution{
  return {key:'rocksuite:'+p.sourceId+':'+r.id,revision:r.revision,withdrawn:false,fields:r.fields,claimIds:r.evidenceIds,
    ...(r.unverified?.length?{unverified:r.unverified.map(mark=>({...mark,since}))}:{}),
    ...(r.id===p.climbId&&p.assembly.publication?{markedReview:{requestId:p.assembly.id}}:{})};
}

describe('rules 8 source-bound pending line',()=>{
  it('keeps the photographed climb and its exact open line in owner view, independently of review',()=>{
    const p=pendingLine(),validated=validateCurrentClimbDelivery(p),c=primary(validated);
    const states=p.records.map(row=>newSourceRecord(row.id,contribution(p,row)));
    const offered=states.find(state=>state.record.id===p.climbId)!.record;
    expect(offered.review).toBeUndefined();
    const ownerState=states.find(state=>state.record.id===p.climbId)!;
    expect(()=>newHumanRecord(ClimbingRecordSchema.parse({...c.fields,id:c.id,revision:1}))).toThrow('Only a source contribution');
    expect(()=>editRecord(ownerState,{expectedRevision:ownerState.record.revision,mutationId:randomUUID(),reset:[],
      patch:{climb:{...offered.climb!,processing:undefined}}})).toThrow('stays bound to the source');
    expect(offered.climb!.drawings).toEqual([]);
    expect(isClimbComplete(offered)).toBe(false);
    const graph=new ClimbingExplorerIndex(states.map(state=>({record:state.record,updatedAt:since})),new Map(),'1');
    const item=graph.item(p.climbId)!;
    expect(item.view!.record.climb?.processing).toEqual(c.fields.climb!.processing);
    expect(item.details.climb).toMatchObject({processing:c.fields.climb!.processing});
    expect(graph.item(c.fields.parentId!)!.view!.children.find(child=>child.id===c.id)?.processing).toEqual(c.fields.climb!.processing);
    expect(remainingClimbProcessing(offered,[{publication:{routes:[{climbId:c.id}]}} as never])).toEqual(c.fields.climb!.processing);
    const rendered:typeof offered.media[number]={id:'stale-render',assetId:'stale-render',revision:1,versionId:'current-native',
      kind:'TOPO',provider:'ROCKDEV',status:'READY',sha256:digest,byteSize:100,mimeType:'image/jpeg',problemIds:[c.id],
      publication:{contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',viewId:'view',revisionId:'current-native',
        imageSha256:digest,photoSha256:p.sourceSha256,originalSha256:p.sourceSha256,preparationEvidenceId:null,
        verificationEvidenceId:'native-check',expectedClimbIds:[c.id],
        routes:[{climbId:c.id,kind:'PROBLEM',number:1,color:'#112233',start:[100,200],inkPixels:1000,labelDrawn:true}]}};
    const owner=new Map(states.map(state=>[state.record.id,state.record]));
    expect(publishedMedia([rendered],owner)).toEqual([]);
    const current={...offered,climb:{...offered.climb!,processing:undefined}};
    expect(publishedMedia([rendered],new Map([...owner,[c.id,current]]))).toHaveLength(1);

  });
  it('retains independently approved artwork on another original, rejects duplicate and overlapping scope',()=>{
    const p=pendingLine(),main=primary(p),work=main.fields.climb!.processing![0]!;
    const projected='9'.repeat(64),original='8'.repeat(64);
    Object.assign(work.source!,{originalPhotoSha256:original,projectedPhotoSha256:projected});
    main.fields.climb!.drawings=primary(preparedDelivery()).fields.climb!.drawings;
    expect(validateCurrentClimbDelivery(p).records.find(r=>r.id===p.climbId)!.fields.climb).toMatchObject({
      drawings:main.fields.climb!.drawings,processing:[work]});
    const shown=ClimbingRecordSchema.parse({...main.fields,id:main.id,revision:1});
    expect(isClimbComplete(shown)).toBe(false);
    expect(pendingSourceLine(shown,main.fields.media[0]!)).toBeUndefined();
    const scoped={...main.fields.media[0]!,preparation:{...main.fields.media[0]!.preparation!,originalSha256:projected}};
    expect(pendingSourceLine(shown,scoped)).toEqual(work);
    const duplicate=structuredClone(p);
    primary(duplicate).fields.climb!.processing!.push({...work,key:'different-key'});
    refused(duplicate,'climb_pending_line_scope_conflict');
    const overlap=structuredClone(p);
    primary(overlap).fields.climb!.processing![0]!.source!.projectedPhotoSha256=p.sourceSha256;
    refused(overlap,'climb_pending_line_conflicting_assertion');
    const other=structuredClone(p);
    primary(other).fields.climb!.processing!.push({ ...work,source:{...work.source!,originalPhotoSha256:'7'.repeat(64),
      projectedPhotoSha256:'6'.repeat(64)}});
    refused(other,'climb_pending_line_scope_conflict');
    primary(other).fields.climb!.processing![1]!.key='second';
    expect(()=>validateCurrentClimbDelivery(other)).not.toThrow();
  });
  it('refuses other blockers, unknown references, omitted or drawn lines, and unprepared photos',()=>{
    const p=pendingLine();
    let attempt=structuredClone(p);
    attempt.assembly.rulesVersion=7;refused(attempt,'climb_processing_not_allowed');
    attempt=structuredClone(p);
    primary(attempt).fields.climb!.processing![0]!.source!.sourceSha256=digest;refused(attempt,'climb_pending_line_evidence_required');
    attempt=structuredClone(p);
    primary(attempt).fields.climb!.processing![0]!.source!.evidenceIds=rock(attempt).evidenceIds;
    refused(attempt,'climb_pending_line_evidence_required');
    attempt=structuredClone(p);
    primary(attempt).fields.climb!.omissions=[{element:'line',reason:'No line',sourceDocumentId:p.sourceDocumentId,
      sourceSha256:p.sourceSha256,assessmentId:randomUUID(),evidenceSha256:digest}];
    expect(()=>validateCurrentClimbDelivery(attempt)).toThrow();
    attempt=structuredClone(p);
    const c=primary(attempt);
    c.fields.climb!.drawings=primary(preparedDelivery()).fields.climb!.drawings;
    refused(attempt,'climb_pending_line_conflicting_assertion');
    attempt=structuredClone(p);
    primary(attempt).fields.media=[];
    refused(attempt,'climb_missing_element_unverified');
    attempt=structuredClone(p);
    delete primary(attempt).fields.media[0]!.preparation;
    refused(attempt,'topo_preparation_required');
    attempt=structuredClone(p);
    const sector=attempt.records.find(r=>r.id==='sector')!;
    if(sector.fields.container!.guideMaps.status!=='ABSENT')throw Error('Fixture');
    sector.fields.container!.guideMaps.assessment.sourceSha256=digest;
    refused(attempt,'container_map_absence_unverified');
  });
});

describe('displayed names and verification in ancestry',()=>{
  it('carries only the displayed marked field across all path shapes and preserves legacy strict wire safely',()=>{
    const p=uncertainCliff(),wall=rock(p),climb=primary(p);
    const rows=p.records.map(row=>newSourceRecord(row.id,contribution(p,row)).record);
    const prior=rows.find(row=>row.id===wall.id)!;
    const label='Published name';
    const mark=(field:'name'|'printedLabel'|'description')=>({field,reason:'DOUBTFUL' as const,sourceIds:['source-a'],since,note:'Faded text'});
    const views=(record:typeof prior)=>{
      const graph=new ClimbingExplorerIndex(rows.map(r=>({record:r.id===record.id?record:r,updatedAt:since})),new Map(),'1');
      const item=ClimbingExplorerItemSchema.parse(graph.item(climb.id));
      const node=new ClimbingEditorBrowseIndex(graph).nodes({mode:'FLAT',q:''}).find(n=>n.problemId===climb.id)!;
      return [RecordViewV2Schema.parse(item.view).ancestors.find(r=>r.id===wall.id)!,
        item.path.find(r=>r.id===wall.id)!,
        ClimbingEditorBrowsePathPartSchema.parse(node.path.find(r=>r.nodeId==='place:'+wall.id))];
    };
    const wallRecord=ClimbingRecordSchema.parse({...prior,name:label,printedLabel:'7',description:'Source description',
      verification:{unverified:[mark('name'),mark('description')]}});
    const legacy=recordViewNameProjection();
    expect(views(wallRecord).every(row=>row.name==='Unnamed cliff · 7'&&!row.verification)).toBe(true);
    const pending=ClimbingRecordSchema.parse({...wallRecord,review:'MARKED_PENDING'});
    expect(views(pending).every(row=>row.name===label&&row.verification?.unverified[0]?.field==='name')).toBe(true);
    setRecordViewNameVerification(true);
    try{
      expect(recordViewNameProjection()).not.toBe(legacy);
      for(const row of views(wallRecord))expect(row).toMatchObject({name:label,verification:{unverified:[mark('name')]}});
      const numbered={...wallRecord,name:'',verification:{unverified:[mark('printedLabel'),mark('description')]}};
      for(const row of views(numbered))expect(row).toMatchObject({
        name:'Unnamed cliff · 7',verification:{unverified:[mark('printedLabel')]}});
      const confirmed={...wallRecord,verification:{unverified:[mark('description')]}};
      for(const row of views(confirmed)){
        expect(row.name).toBe(label);
        expect(row.verification).toBeUndefined();
      }
    } finally {setRecordViewNameVerification(false);}
  });
});

describe('rules 8 source-bound provisional cliff',()=>{
  it('draws no coordinate, marks its atomic physical relation, and clears only through confirmation or another valid fact',()=>{
    const p=validateCurrentClimbDelivery(uncertainCliff()),c=primary(p),origin=contribution(p);
    const state=newSourceRecord(c.id,origin);
    expect(state.record).toMatchObject({review:'MARKED_PENDING',parentId:rock(p).id,climb:{rockId:rock(p).id},
      verification:{unverified:[{field:'climb',key:'rockId',reason:'DOUBTFUL',evidenceIds:c.unverified![0]!.evidenceIds}]}});
    expect(isClimbComplete(state.record)).toBe(false);
    const corrected=editRecord(state,{expectedRevision:state.record.revision,mutationId:randomUUID(),reset:[],
      patch:{climb:{...state.record.climb!,locationHint:{description:'Approach from lower trail',evidenceIds:c.evidenceIds}}}});
    expect(corrected.record.verification?.unverified[0]?.key).toBe('rockId');
    expect(()=>acceptReview(corrected,corrected.record.revision)).toThrow('not pending review');
    const verified=confirmRecord(corrected,{expectedRevision:corrected.record.revision,paths:[{field:'climb',key:'rockId'}]},'synthetic-editor',since);
    expect(verified.record.review).toBeUndefined();
    expect(verified.record.verification).toBeUndefined();
    expect(verified.record.climb?.locationHint?.description).toBe('Approach from lower trail');
    expect(verified.record.spatial.point).toBeNull();
    expect(verified.record.climb!.processing).toEqual(c.fields.climb!.processing);
    const locatedWall={...newSourceRecord(rock(p).id,contribution(p,rock(p))).record,spatial:rock(preparedDelivery()).fields.spatial};
    expect(recordUnlocatedLocally(state.record)).toBe(true);
    expect(recordUnlocated(c.id,new Map([[c.id,state.record],[locatedWall.id,locatedWall]]),new Map())).toBe(true);
    expect(recordUnlocated(c.id,new Map([[c.id,verified.record],[locatedWall.id,locatedWall]]),new Map())).toBe(false);
  });
  it('refuses independent/missing mark evidence, coordinates, non-cliff or alternate parent and context references',()=>{
    const p=uncertainCliff();
    let attempt=structuredClone(p);
    delete primary(attempt).unverified![0]!.evidenceIds;
    refused(attempt,'marked_cliff_placement_evidence_required');
    attempt=structuredClone(p);rock(attempt).evidenceIds=[];
    refused(attempt,'marked_cliff_placement_evidence_required');
    attempt=structuredClone(p);rock(attempt).fields.spatial=rock(preparedDelivery()).fields.spatial;
    refused(attempt,'rock_position_evidence_required');
    attempt=structuredClone(p);rock(attempt).fields.kind='BOULDER';
    refused(attempt,'marked_cliff_placement_invalid');
    attempt=structuredClone(p);rock(attempt).referenceRevision=1;
    expect(()=>validateCurrentClimbDelivery(attempt)).toThrow();
    attempt=structuredClone(p);delete attempt.assembly.publication;
    refused(attempt,'marked_cliff_placement_invalid');
    attempt=structuredClone(p);primary(attempt).fields.parentId='sector';
    expect(()=>validateCurrentClimbDelivery(attempt)).toThrow();
    attempt=structuredClone(p);primary(attempt).assertedFields=['climb'];
    refused(attempt,'unverified_field_not_stated');
  });
  it('accepts a pinned, independently resolved cliff reference and a known unpinned cliff with source whereabouts',()=>{
    const p=uncertainCliff(),wall=rock(p),main=primary(p);
    const spatial=rock(preparedDelivery()).fields.spatial;
    const existing=ClimbingRecordSchema.parse({...wall.fields,id:wall.id,revision:17,spatial});
    const reference=sourceContextReference(existing);
    p.records=p.records.map(row=>row.id===wall.id?{...reference,revision:17}:row);
    expect(validateCurrentClimbDelivery(p).records.find(row=>row.id===wall.id)?.referenceRevision).toBe(17);
    expect(primary(p).unverified?.[0]?.evidenceIds?.every(id=>main.evidenceIds.includes(id))).toBe(true);
    const known=uncertainCliff();
    delete known.assembly.publication;delete known.assembly.humanReview;delete primary(known).unverified;
    const assessmentId=randomUUID();known.assembly.assessmentIds.push(assessmentId);
    primary(known).fields.climb!.locationHint={description:'Publisher gives the named wall above the old path',evidenceIds:primary(known).evidenceIds};
    primary(known).fields.climb!.omissions=[{element:'location',reason:'No point printed',
      sourceDocumentId:known.sourceDocumentId,sourceSha256:known.sourceSha256,assessmentId,evidenceSha256:digest}];
    expect(()=>validateCurrentClimbDelivery(known)).not.toThrow();
  });
  it('selects a competing verified paired placement, reports a disagreement, and restores a marked pair on withdrawal',()=>{
    const p=uncertainCliff(),origin=contribution(p),state=newSourceRecord(p.climbId,origin);
    const verified:Contribution={...origin,key:'other:source',publicationDate:'2020',markedReview:undefined,unverified:undefined,
      fields:{...origin.fields,parentId:'confirmed-cliff',climb:{...origin.fields.climb!,rockId:'confirmed-cliff'}}};
    const newer={...origin,publicationDate:'2025',revision:2};
    const disputed=contribute(contribute(state,verified),newer);
    expect(disputed.record.parentId).toBe('confirmed-cliff');
    expect(disputed.record.climb!.rockId).toBe('confirmed-cliff');
    expect(disputed.record.sourceResolution?.unresolved).toContain('parentId');
    expect(disputed.record.verification).toBeUndefined();
    expect(disputed.record.review).toBeUndefined();
    const onlyTentative=contribute(disputed,{...verified,withdrawn:true,revision:2});
    expect(onlyTentative.record).toMatchObject({parentId:rock(p).id,climb:{rockId:rock(p).id},review:'MARKED_PENDING'});
    const withdrawn=contribute(onlyTentative,{...newer,withdrawn:true,revision:3});
    expect(withdrawn.record.stage).toBe('ARCHIVED');
    expect(withdrawn.record.review).toBeUndefined();
    expect(withdrawn.record.verification).toBeUndefined();
  });
});

describe('pending public marks honor verified context and manual edits',()=>{
  it('keeps pending historical editions immutable without reasserting their marks',()=>{
    const p=preparedDelivery(),base=contribution(p);
    const origin:Contribution={...base,publicationDate:'2024',markedReview:{requestId:p.assembly.id},
      fields:{...base.fields,description:'Literal source note'},unverified:[{field:'description',reason:'DOUBTFUL',since}]};
    const proposed=newSourceRecord(p.climbId,origin);
    const accepted=contribute(proposed,{...origin,publicationDate:'2025',revision:2,markedReview:undefined,unverified:undefined});
    expect(accepted.priorEditions?.[0]).toEqual(origin);
    expect(accepted.record.description).toBe(origin.fields.description);
    expect(accepted.record.verification).toBeUndefined();
    expect(accepted.record.review).toBeUndefined();
  });
  it('publishes the literal and its exact mark, and rejects unrelated edits or overwriting a verified value',()=>{
    const p=preparedDelivery(),main=primary(p),initial=contribution(p),state=newSourceRecord(main.id,initial);
    const active:Contribution={...initial,revision:2,fields:{...initial.fields,description:'Possibly a left start'},
      markedReview:{requestId:p.assembly.id},unverified:[{field:'description',reason:'DOUBTFUL',note:'Position unclear',since}]};
    const visible=contribute(state,active);
    expect(markedReviewUpdateIssue(state,visible,active)).toBeUndefined();
    expect(visible.record).toMatchObject({review:'MARKED_PENDING',description:'Possibly a left start',
      verification:{unverified:[{field:'description',reason:'DOUBTFUL',note:'Position unclear',sourceIds:[p.sourceId]}]}});
    expect(isClimbComplete(visible.record)).toBe(false);
    const unrelated={...active,fields:{...active.fields,name:'A new name awaiting review'}};
    expect(markedReviewUpdateIssue(state,contribute(state,unrelated),unrelated)).toBe('marked_public_verified_or_unmarked_change');
    const initiallyVerified=newSourceRecord(main.id,{...initial,fields:{...initial.fields,description:'Known start'}});
    expect(markedReviewUpdateIssue(initiallyVerified,contribute(initiallyVerified,active),active)).toBe('marked_public_verified_or_unmarked_change');
    const retained=editRecord(state,{expectedRevision:state.record.revision,mutationId:randomUUID(),reset:[],patch:{description:'Field inspection'}});
    const disagreed=contribute(retained,active);
    expect(markedReviewUpdateIssue(retained,disagreed,active)).toBeUndefined();
    expect(disagreed.record.description).toBe('Field inspection');
    expect(disagreed.record.verification).toBeUndefined();
    expect(disagreed.record.review).toBeUndefined();
    const oldHidden=applyDeliveredClaim(state,main.id,active,{requestId:p.assembly.id},undefined,true);
    expect(oldHidden.record.description).toBe('');
    expect(oldHidden.pendingUpdate).toBeDefined();
    expect(markedReviewUpdateIssue(oldHidden,visible,active)).toBe('marked_public_other_review_pending');
    const complete=p.records.map(row=>({record:row.id===main.id?visible.record:newSourceRecord(row.id,contribution(p,row)).record,updatedAt:since}));
    const index=new ClimbingExplorerIndex(complete,new Map(),'123');
    const editor=new ClimbingEditorBrowseIndex(index);
    expect(editor.page({mode:'FLAT',pendingReview:true},JSON.stringify).nodes.find(row=>row.problemId===main.id)).toMatchObject({
      description:'Possibly a left start',review:'MARKED_PENDING',pendingReview:true,
      verification:visible.record.verification});
    expect(ClimbingRecordSchema.parse(visible.record).review).toBe('MARKED_PENDING');
  });
});

it('binds an owner trace to its visible source, exact members, revisions and clean asset',async()=>{
  const {ownerTraces}=await import('../src/climbing/published-media.js');
  const original='a'.repeat(64),clean='b'.repeat(64),version=randomUUID(),origin='guide-photo:'+original;
  const source={kind:'PHOTO',status:'READY',provider:'CATALOG',id:origin,sha256:original,assetId:'asset',problemIds:['p']};
  const frame={...source,id:'guide-frame:'+clean,sha256:clean,assetId:'background',versionId:version};
  const media=[source,frame] as any;
  const record={climb:{},id:'p',parentId:'rock',revision:4,media:[source],printedLabel:'12'} as any;
  const records=new Map([['p',record]]);
  const line={climbId:'p',label:'12',revision:4,points:[{x:.1,y:.3},{x:.2,y:.1}],placement:{x:.5,y:.6,point:1}};
  const proof={contract:'rockexplorer.trace.v2',original,clean,version,origin,asset:'asset',backgroundId:'background',
    parent:'rock',lines:[line],size:[1024,768]};
  const check=()=>ownerTraces(record,media,records,[proof]);
  expect(check()).toHaveLength(1);
  expect(ownerTraces(record,media,records)).toHaveLength(0);
  record.revision++;
  expect(check()).toHaveLength(0);
  record.revision--;
  frame.versionId=randomUUID();
  expect(check()).toHaveLength(0);
  frame.versionId=version;
  source.problemIds.push('another');
  expect(check()).toHaveLength(0);
});

it('projects only reviewed routes without losing the source or showing a partial on a missing climb',async()=>{
  const {ownerTraces,tracePresentation}=await import('../src/climbing/published-media.js');
  const original='a'.repeat(64),clean='b'.repeat(64),version=randomUUID(),origin='guide-photo:'+original;
  const source={kind:'PHOTO',status:'READY',provider:'CATALOG',id:origin,sha256:original,assetId:'asset',problemIds:['p','q']};
  const frame={...source,id:'guide-frame:'+clean,sha256:clean,assetId:'background',versionId:version,problemIds:['p']};
  const media=[source,frame] as any;
  const claims=['p','q'].map(id=>({id,parent:'rock',revision:4,label:id,members:['p','q']}));
  const records=new Map(claims.map(c=>[c.id,{climb:{},id:c.id,parentId:'rock',revision:4,media:[source],printedLabel:c.id} as any]));
  const line={climbId:'p',label:'p',parent:'rock',members:['p','q'],revision:4,points:[{x:.1,y:.3},{x:.2,y:.1}],placement:{x:.5,y:.6,point:1}};
  const proof={contract:'rockexplorer.trace.v2',original,clean,version,origin,asset:'asset',backgroundId:'background',
    parent:'rock',lines:[line],size:[1024,768],coverage:{contract:'rockexplorer.coverage.v1',claims,missing:['q']}};
  const check=(id:string)=>ownerTraces(records.get(id),media,records,[proof]);
  expect(check('p')).toHaveLength(1);
  expect(tracePresentation(media,check('p'))[0]!.problemIds).toEqual(['p']);
  expect(check('q')).toHaveLength(0);
  expect(tracePresentation(media,check('q'))[0]!.problemIds).toEqual(['p','q']);
  expect(source.problemIds).toEqual(['p','q']);
  records.get('q').revision++;
  expect(check('p')).toHaveLength(0);
});
