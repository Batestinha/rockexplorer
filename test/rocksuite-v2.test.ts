import {RecordViewV2Schema} from '../src/climbing/record-view.js';
import {ropedCreationRecord} from '../src/climbing/roped-command.js';
import {publishedMedia} from '../src/climbing/published-media.js';
import {describe,it,expect} from 'vitest';
import {aggregateVotes,resolveRatings,type CommunityVoteEventV1} from '../src/climbing/ratings.js';
import {ClimbingRecordSchema,assertClimbingGraph,type ClimbingRecord} from '../src/climbing/model.js';
import {newHumanRecord,newSourceRecord,contribute,editRecord,resolveRecordState,mergeRecordStates,type RecordState} from '../src/climbing/record-state.js';
import {completePhysicalHierarchy} from '../src/climbing/automatic-hierarchy.js';
import {resolveSourceFields} from '../src/climbing/source-resolution.js';
import {assertImportedBoundaries} from '../src/climbing/imported-boundaries.js';
import {routeSummary} from '../src/climbing/roped-records.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {TopoPublicationV2Schema} from '../src/climbing/topo-publication.js';
import {mediaViews} from '../src/climbing/media-views.js';
import {identityMatches} from '../src/climbing/identity-policy.js';
import {canHostClimbMedia,topoNumberingPlan} from '../src/climbing/topo-numbering.js';
import {PublicationDateSchema} from '../src/climbing/source-resolution.js';
import {emptyRopedClimb,emptyRouteStructure} from '../src/climbing/roped-model.js';

const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const vote=(n:number,grade='6B',quality:number|null=2):CommunityVoteEventV1=>({contract:'rocksuite.community-vote.v1',eventId:uuid(n),
  voterId:uuid(n),climbId:'climb',revision:1,operation:'UPSERT',eligibleCompletedAscent:true,consented:true,scale:'FONT',grade,quality});
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null)=>ClimbingRecordSchema.parse({id,kind,parentId,revision:1,
  name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  grade:kind==='PROBLEM'?{system:'Font',value:'6A'}:null,characteristics:[],sources:[],media:[],establishment:[],
  sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const edit=(state:RecordState,patch:object)=>editRecord(state,{mutationId:uuid(100),expectedRevision:state.record.revision,patch,reset:[]});
it('retains a cited guide classification in the current record view without guessing pitches or protection',()=>{
  const {id:_,revision:__,...fields}=record('route','ROUTE','cliff');
  const type={id:'type',kind:'TYPE' as const,text:'Multipitch',sourceId:'guide',evidenceIds:['type-proof']};
  const style={id:'style',kind:'STYLE' as const,text:'Adventure',sourceId:'guide',evidenceIds:['style-proof']};
  const contribution={key:'guide',revision:1,withdrawn:false,claimIds:['type-proof','style-proof'],
    fields:{...fields,description:'Follow the crack.',roped:emptyRopedClimb(),route:emptyRouteStructure(),
      information:{schemaVersion:1 as const,classifications:[style,type]}}};
  const before=newSourceRecord('route',contribution);
  const view=(state:RecordState)=>RecordViewV2Schema.parse(new ClimbingExplorerIndex(
    [record('cliff','CLIFF'),state.record].map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),
    new Map(),'1').item('route')!.view);
  expect(view(before).record).toMatchObject({description:'Follow the crack.',roped:{protectionStyle:'UNKNOWN'},
    information:{classifications:[style,type]},route:{statedPitchCount:null,pitchIds:[]}});
  expect(routeSummary(view(before).record,()=>undefined)).toMatchObject({complete:false,pitchCount:null});
  const aid={...style,text:'Aid',evidenceIds:['updated-style-proof']};
  const revised={...contribution,revision:2,claimIds:['type-proof','updated-style-proof'],
    fields:{...contribution.fields,information:{schemaVersion:1 as const,classifications:[aid,type]}}};
  const after=contribute(before,revised);
  expect(view(after).record.information?.classifications).toEqual([aid,type]);
  expect(view(after).record.roped!.protectionStyle).toBe('UNKNOWN');
  expect(contribute(after,revised)).toEqual(after);
  const single={...after.record,information:{schemaVersion:1 as const,classifications:[{...type,text:'Single'}]}};
  expect(routeSummary(single,()=>undefined)).toMatchObject({complete:true,pitchCount:1});
  const stated={...after.record,route:{...emptyRouteStructure(),statedPitchCount:3}};
  expect(routeSummary(stated,()=>undefined)).toMatchObject({complete:false,pitchCount:3});
  const pitch=record('p1','PITCH','route'),otherPitch=record('p2','PITCH','route');
  const withChildren={...after.record,route:{...emptyRouteStructure(),pitchSequenceComplete:true,pitchIds:[pitch.id,otherPitch.id]}};
  expect(routeSummary(withChildren,id=>id===pitch.id?pitch:otherPitch)).toMatchObject({complete:true,pitchCount:2});
});
it('keeps printed readings from each active source, alongside independently resolved difficulty',()=>{
  const {id:_,revision:__,...fields}=record('route','ROUTE','cliff');
  const table={id:'one-table',kind:'TABLE' as const,text:'V+V+, 6c+?/A0, 6a?',sourceId:'one',evidenceIds:['table']};
  const caption={...table,id:'one-caption',kind:'PHOTO_CAPTION' as const,text:'V+, 6c+?/A0, 6a?',evidenceIds:['caption']};
  const diagram={...table,id:'one-diagram',kind:'SCHEMATIC' as const,text:'V',evidenceIds:['line-art']};
  const first={key:'guide-one',revision:1,withdrawn:false,publicationDate:'2024',claimIds:['table','caption','line-art'],
    fields:{...fields,grade:{system:'French',value:'6a'},roped:emptyRopedClimb(),route:emptyRouteStructure(),
      information:{schemaVersion:1 as const,gradeReadings:[table,caption,diagram]}}};
  const other={...table,id:'two-table',sourceId:'two',text:'6a or 6a+',evidenceIds:['other-table']};
  const second={...first,key:'guide-two',publicationDate:'2025',claimIds:other.evidenceIds,
    fields:{...first.fields,information:{schemaVersion:1 as const,gradeReadings:[other]}}};
  const state=contribute(newSourceRecord('route',first),second);
  const view=RecordViewV2Schema.parse(new ClimbingExplorerIndex(
    [record('cliff','CLIFF'),state.record].map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),
    new Map(),'1').item('route')!.view);
  expect(view.record.information?.gradeReadings).toEqual([other,table,caption,diagram]);
  expect(view.record.grade).toEqual({system:'French',value:'6a'});
  expect(view.record.route).toMatchObject({pitchIds:[],statedPitchCount:null});
  expect(contribute(state,second)).toEqual(state);
});
describe('one rating authority',()=>{
  it('counts voters separately per field and uses equal-weight medians and normalized means',()=>{
    const votes=[vote(1,'6A',0),vote(2,'6B',1),vote(3,'6B',2),vote(4,'6B+',3),vote(5,'6C',3),vote(6,'6C',null)];
    const a=aggregateVotes([...votes,{...vote(1,'6A',0),revision:2,eventId:uuid(99)}],'FONT');
    expect(a).toMatchObject({gradeEverEstablished:true,qualityEverEstablished:true,
      grade:{lower:'6B',upper:'6B+',voters:6},quality:{value:1.8,voters:5}});
    const r=resolveRatings({kind:'PROBLEM',createdByHuman:true,baseline:{system:'Font',value:'5'},sourceQuality:null,authority:a});
    expect(r.grade).toMatchObject({value:{value:'6B–6B+'},editableInRockDev:false,status:'CONSENSUS'});
    expect(r.quality).toMatchObject({value:1.8,status:'CONSENSUS'});
  });
  it('keeps the lock below quorum, recalculates provisionally and does not fall back at zero',()=>{
    const previous=aggregateVotes([1,2,3,4,5].map(n=>vote(n)),'FONT');
    const a=aggregateVotes([vote(1,'6C')],'FONT',previous);
    const r=resolveRatings({kind:'PROBLEM',createdByHuman:true,baseline:{system:'Font',value:'5'},sourceQuality:null,authority:a});
    expect(r.grade).toMatchObject({status:'PROVISIONAL',value:{value:'6C'},editableInRockDev:false});
    const zero=resolveRatings({kind:'PROBLEM',createdByHuman:true,baseline:{system:'Font',value:'5'},sourceQuality:null,
      authority:aggregateVotes([],'FONT',a)});
    expect(zero.grade).toMatchObject({status:'NONE',value:null,everEstablished:true,editableInRockDev:false});
  });
  it('distinguishes zero, unknown scale and unrated, and refuses ineligible votes',()=>{
    const resolve=(sourceQuality:{stars:number;outOf?:number}|null)=>resolveRatings({kind:'PROBLEM',createdByHuman:false,baseline:null,sourceQuality}).quality;
    expect(resolve({stars:3,outOf:5})).toMatchObject({value:1.8,status:'SOURCE'});
    expect(resolve({stars:0,outOf:5})).toMatchObject({value:0,status:'SOURCE'});
    expect(resolve({stars:3})).toMatchObject({value:null,status:'UNSCALED'});
    expect(resolve(null)).toMatchObject({value:null,status:'NONE'});
    expect(()=>aggregateVotes([{...vote(1),consented:false}],'FONT')).toThrow();
  });
  it('enforces editing on generic owner commands and cannot reopen it through a merge',()=>{
    let human=newHumanRecord(record('climb','PROBLEM'));
    human=edit(human,{grade:{system:'Font',value:'6C'}});
    expect(human.record.grade?.value).toBe('6C');
    human={...human,ratingAuthority:aggregateVotes([1,2,3,4,5].map(n=>vote(n)),'FONT')};
    expect(()=>edit(human,{grade:{system:'Font',value:'5'}})).toThrow(/before consensus/);
    expect(()=>edit(human,{characteristics:[{key:'QUALITY',valueSchemaVersion:1,value:{stars:3,outOf:3}}]})).toThrow(/Quality/);
    const {id:_,revision:__,...fields}=record('import','PROBLEM');
    const imported=newSourceRecord('import',{key:'book',revision:1,withdrawn:false,fields,claimIds:[]});
    expect(()=>edit(imported,{grade:{system:'Font',value:'5'}})).toThrow(/starting grade/);
    const merged=mergeRecordStates(human,newHumanRecord(record('other','PROBLEM')),{mutationId:uuid(9),sourceId:'other',targetId:'climb',
      expectedSourceRevision:1,expectedTargetRevision:human.record.revision,choices:{name:'TARGET',grade:'TARGET'}});
    expect(merged.ratingAuthority?.gradeEverEstablished).toBe(true);
    expect(()=>edit(merged,{grade:{system:'Font',value:'5'}})).toThrow();
  });
});
describe('physical identity and organizational context',()=>{
  it('completes every level for both rock forms and climbs whose rock is unknown without creating positions',()=>{
    const states=new Map(['BOULDER','CLIFF','PROBLEM','ROUTE'].map(kind=>[kind,newHumanRecord(record(kind,kind as ClimbingRecord['kind']))]));
    const identity=(kind:string,parts:readonly string[])=>kind+':'+parts.join(':');
    const changed=completePhysicalHierarchy(states,identity),all=new Map([...states,...changed]);
    assertClimbingGraph([...all.values()].map(s=>s.record));
    for(const s of all.values())expect(s.record.spatial.point).toBeNull();
    expect(all.get('PROBLEM')?.record.climb).toMatchObject({ownership:'SECTOR',rockId:null});
    expect(all.get('ROUTE')?.record.climb?.regionId).toBeTruthy();
    expect(completePhysicalHierarchy(all,identity).size).toBe(0);
  });
  it('allows problems and routes on the same cliff or boulder and keeps all climbs off the map',()=>{
    for(const form of ['BOULDER','CLIFF'] as const){
      const states=new Map([record('rock',form),record('p','PROBLEM','rock'),record('r','ROUTE','rock')].map(r=>[r.id,newHumanRecord(r)]));
      for(const [id,state] of completePhysicalHierarchy(states,(kind,parts)=>kind+parts.join(':')))states.set(id,state);
      assertClimbingGraph([...states.values()].map(s=>s.record));
      const entries=[...states.values()].map(s=>({record:s.record,updatedAt:'2026-11-17T00:00:00Z',createdByHuman:s.createdByHuman}));
      const index=new ClimbingExplorerIndex(entries,new Map(),'1');
      expect(index.item('p')?.geometry).toBeNull();expect(index.item('r')?.geometry).toBeNull();
      expect(routeSummary(states.get('r')!.record,()=>undefined)).toMatchObject({complete:true,pitchCount:1,lengthMetres:null});
    }
  });
});
it('uses publication dates per stated field and preserves a tied prior baseline',()=>{
  const {id:_,revision:__,...fields}=record('p','PROBLEM');
  const older={key:'z',fields:{...fields,name:'Older',description:'Old description'},publicationDate:'2000-01-01'};
  const newer={key:'a',fields:{...fields,name:'Newer'},publicationDate:'2020-01-01'};
  expect(resolveSourceFields([older,newer],fields).fields).toMatchObject({name:'Newer',description:'Old description'});
  const tied={...older,publicationDate:newer.publicationDate};
  expect(resolveSourceFields([newer,tied],older.fields)).toMatchObject({fields:{name:'Older'},unresolved:expect.arrayContaining(['name'])});
});
it('keeps a stated outline with its GUIDEBOOK boundary; an UNKNOWN block never displaces it (2.8.7)',()=>{
  const {id:_,revision:__,...fields}=record('s','SECTOR');
  const square={type:'Polygon' as const,coordinates:[[[-9.49,38.78],[-9.48,38.78],[-9.48,38.79],[-9.49,38.79],[-9.49,38.78]]]};
  const container=(basis:'GUIDEBOOK'|'UNKNOWN')=>({schemaVersion:1 as const,neighbourEvidenceIds:['n'],
    boundary:{basis,evidenceIds:basis==='GUIDEBOOK'?['b']:[]},guideMaps:{status:'PRESENT' as const,mapIds:['m']}});
  const at={type:'Point' as const,coordinates:[-9.485,38.785] as [number,number]};
  const outlined={key:'guide',publicationDate:'2010',fields:{...fields,container:container('GUIDEBOOK'),spatial:{...fields.spatial,footprint:square,evidenceIds:['b']}}};
  const check=(r:typeof fields,claims=false)=>()=>assertImportedBoundaries([{...r,id:'s',revision:1} as ClimbingRecord],undefined,{claims});
  // A newer reading restates only the position: its spatial wins, the outline stays with the guidebook boundary.
  const located={key:'web',publicationDate:'2024',fields:{...fields,spatial:{...fields.spatial,point:at,precision:'APPROXIMATE' as const,evidenceIds:['p']}}};
  const a=resolveSourceFields([outlined,located],fields).fields;
  expect(a.container?.boundary.basis).toBe('GUIDEBOOK');expect(a.spatial.footprint).toEqual(square);expect(a.spatial.point).toEqual(at);
  expect(check(a)).not.toThrow();
  // e7 (a): a later contributor's UNKNOWN block beside another's GUIDEBOOK outline keeps the outline and the GUIDEBOOK basis,
  // while the rest of the block (its guide maps) follows the newer claim.
  const later={key:'rocksuite:later',publicationDate:'2024',fields:{...fields,container:{...container('UNKNOWN'),guideMaps:{status:'PRESENT' as const,mapIds:['m2']}},
    spatial:{...fields.spatial,point:at,precision:'APPROXIMATE' as const,evidenceIds:['p']}}};
  const b=resolveSourceFields([outlined,later],fields).fields;
  expect(b.container?.boundary).toEqual(outlined.fields.container.boundary);expect(b.container?.guideMaps).toEqual({status:'PRESENT',mapIds:['m2']});
  expect(b.spatial.footprint).toEqual(square);expect(b.spatial.point).toEqual(at);expect(check(b)).not.toThrow();
  // Ingestion quality's adopted records: outlines from contributors that state no block, then Rockingest's honest UNKNOWN
  // block. The outline stays; the record shows UNKNOWN beside it, which a resolved record may.
  const outlineOnly={key:'source_access:'+'a'.repeat(64),publicationDate:'2015',fields:{...fields,spatial:{...fields.spatial,footprint:square,evidenceIds:['o']}}};
  const adopted={key:'rocksuite:adopt',publicationDate:'2024',fields:{...fields,container:container('UNKNOWN')}};
  const c=resolveSourceFields([outlineOnly,adopted],fields).fields;
  expect(c.container?.boundary.basis).toBe('UNKNOWN');expect(c.spatial.footprint).toEqual(square);expect(check(c)).not.toThrow();
  // A delivered claim is checked strictly: UNKNOWN with its own outline, or GUIDEBOOK without one, is refused.
  expect(check({...fields,container:container('UNKNOWN'),spatial:{...fields.spatial,footprint:square}},true)).toThrow('source_boundary_basis_mismatch');
  expect(check({...fields,container:container('GUIDEBOOK')},true)).toThrow('source_boundary_basis_mismatch');
  expect(check({...fields,container:container('GUIDEBOOK')})).toThrow('source_boundary_basis_mismatch');
  // One claim stating both resolves exactly as it states them; with no block anywhere, spatial resolves as before.
  expect(resolveSourceFields([outlined],fields).fields.spatial.footprint).toEqual(square);
  expect(resolveSourceFields([outlineOnly,located],fields).fields.spatial).toEqual(located.fields.spatial);
});
it('does not turn a newer partial source into erasure and preserves unknown-date conflicts',()=>{
  const {id:_,revision:__,...fields}=record('p','PROBLEM');
  const old={key:'old',publicationDate:'2000',fields:{...fields,description:'Retained',characteristics:[{key:'QUALITY' as const,valueSchemaVersion:1 as const,value:{stars:3,outOf:5}}]}};
  const fresh={key:'new',publicationDate:'2026',fields:{...fields,name:'New name'}};
  const resolved=resolveSourceFields([old,fresh],old.fields);
  expect(resolved.fields.description).toBe('Retained');expect(resolved.fields.characteristics).toEqual(old.fields.characteristics);
  expect(resolved.unresolved).not.toContain('characteristics');
  const unknown={...fresh,publicationDate:null,fields:{...fresh.fields,description:'Undated statement'}};
  expect(resolveSourceFields([old,unknown],old.fields)).toMatchObject({fields:{description:'Retained'},unresolved:expect.arrayContaining(['description'])});
  expect(resolveSourceFields([old,{...fresh,assertedFields:['characteristics']}],old.fields).fields.characteristics).toEqual(old.fields.characteristics);
  expect(PublicationDateSchema.safeParse('2025-02-29').success).toBe(false);
  expect(PublicationDateSchema.safeParse('2024-02-29').success).toBe(true);
});
it('retains surveyed positions and known protection when a newer source supplies empty defaults',()=>{
  const {id:_,revision:__,...fields}=record('cliff','CLIFF');
  const spatial:ClimbingRecord['spatial']={...fields.spatial,point:{type:'Point',coordinates:[-9,38]},precision:'PRECISE',horizontalUncertaintyMetres:2};
  const older={key:'old',publicationDate:'2010',fields:{...fields,spatial}};
  const newer={key:'new',publicationDate:'2020',fields};
  expect(resolveSourceFields([older,newer],older.fields).fields.spatial).toEqual(spatial);
  expect(resolveSourceFields([older,{...newer,assertedFields:['spatial']}],older.fields).fields.spatial).toEqual(fields.spatial);
  const route=ropedCreationRecord('route','ROUTE','rock','Route');
  const sport={...route,roped:{...route.roped!,protectionStyle:'SPORT' as const}};
  expect(resolveSourceFields([{...older,fields:sport},{...newer,fields:route}],sport).fields.roped?.protectionStyle).toBe('SPORT');
});
it('retains omitted facts across dated editions, but honors revision corrections and source withdrawal',()=>{
  const {id:_,revision:__,...fields}=record('edition','PROBLEM');
  const original={key:'book',revision:1,withdrawn:false,publicationDate:'2000',claimIds:[],fields:{...fields,description:'Older detail'}};
  let state=newSourceRecord('edition',original);
  state=contribute(state,{...original,revision:2,publicationDate:'2026',fields:{...fields,name:'New name'}});
  expect(state.record).toMatchObject({name:'New name',description:'Older detail'});
  expect(state.priorEditions).toHaveLength(1);
  const newer={...original,revision:3,publicationDate:'2026',fields:{...fields,name:'New name',description:'Revised detail'}};
  state=contribute(state,newer);expect(state.record.description).toBe('Revised detail');
  state=contribute(state,{...newer,revision:4,fields:{...fields,name:'New name'}});
  expect(state.record.description).toBe('Older detail');
  expect(state.priorEditions).toHaveLength(1);
  state=contribute(state,{...newer,revision:5,withdrawn:true});
  expect(state.record).toMatchObject({description:'',stage:'ARCHIVED'});
  expect(state.priorEditions).toHaveLength(1);
});
it('keeps the current active baseline when an undated source prevents choosing a newer edition',()=>{
  const {id:_,revision:__,...fields}=record('p','PROBLEM');
  const old={key:'old',publicationDate:'2000',fields:{...fields,name:'Current'}};
  const newer={key:'newer',publicationDate:'2026',fields:{...fields,name:'Newer'}};
  const unknown={key:'unknown',publicationDate:null,fields:{...fields,name:'Undated'}};
  expect(resolveSourceFields([old,newer,unknown],old.fields)).toMatchObject({fields:{name:'Current'},unresolved:expect.arrayContaining(['name'])});
});
it('reuses nearby containers from child observations without inventing their coordinates',()=>{
  const a={...record('a','BOULDER'),spatial:{...record('a','BOULDER').spatial,point:{type:'Point' as const,coordinates:[-9,39] as [number,number]}}};
  const b={...record('b','CLIFF'),spatial:{...a.spatial,point:{type:'Point' as const,coordinates:[-9.0001,39] as [number,number]}}};
  const states=new Map([a,b].map(r=>[r.id,newHumanRecord(r)]));
  for(const [id,s] of completePhysicalHierarchy(states,(kind,parts)=>kind+parts.join(':')))states.set(id,s);
  expect(states.get('a')!.record.parentId).toBe(states.get('b')!.record.parentId);
  expect([...states.values()].filter(s=>s.record.kind==='SECTOR')).toHaveLength(1);
  for(const s of states.values())if(s.record.generated)expect(s.record.spatial.point).toBeNull();
  for(const s of states.values())expect(resolveRecordState(s).parentId).toBe(s.record.parentId);
});
it('retains partial ancestor assignments after unrelated edits',()=>{
  const states=new Map([record('region','REGION'),record('climb','PROBLEM','region')].map(r=>[r.id,newHumanRecord(r)]));
  for(const [id,s] of completePhysicalHierarchy(states,(kind,parts)=>kind+parts.join(':')))states.set(id,s);
  const climb=states.get('climb')!,next=edit(climb,{description:'New factual description'});
  expect(next.record.parentId).toBe(climb.record.parentId);expect(next.record.climb).toEqual(climb.record.climb);
  assertClimbingGraph([...states.values()].map(s=>s.record.id==='climb'?next.record:s.record));
});
const publication=()=>TopoPublicationV2Schema.parse({contract:'rocksuite.topo-publication.v2',renderer:'rocksuite.topo-renderer.v2',
  viewId:'view',revisionId:'revision',imageSha256:'a'.repeat(64),photoSha256:'b'.repeat(64),originalSha256:'c'.repeat(64),
  preparationEvidenceId:uuid(97),verificationEvidenceId:'native-proof',expectedClimbIds:['problem','route'],routes:[
    {climbId:'problem',kind:'PROBLEM',number:1,color:'#ff00e3',start:[10,20],inkPixels:4,labelDrawn:true},
    {climbId:'route',kind:'ROUTE',number:2,color:'#ff00e3',start:[40,20],inkPixels:8,labelDrawn:true}]});
it('requires every expected annotation to have real ink and its freshly numbered label',()=>{
  const p=publication();expect(p.routes.map(r=>r.number)).toEqual([1,2]);
  for(const changed of [
    {...p,routes:p.routes.slice(0,1)},
    {...p,routes:p.routes.map((r,i)=>i?{...r,inkPixels:0}:r)},
    {...p,routes:p.routes.map((r,i)=>i?{...r,labelDrawn:false}:r)},
    {...p,routes:p.routes.map(r=>({...r,number:r.number+10}))},
    {...p,routes:[{...p.routes[0]!,start:[50,20]},p.routes[1]]},
  ])expect(TopoPublicationV2Schema.safeParse(changed).success).toBe(false);
});
const preparation={schemaVersion:1,owner:'ROCKINGEST',recipe:'topo-cleanup-v1',sourceId:uuid(90),sourceDocumentId:uuid(91),
  originalSha256:publication().originalSha256,outputSha256:publication().photoSha256,sourcePages:[1],cleanupId:uuid(96),
  verificationId:uuid(97),outcome:'CLEANED',reason:'Verified cleanup',lineMatchingSha256:'d'.repeat(64)} as const;
const background=()=>({id:'clean',assetId:'clean',revision:1,kind:'PHOTO' as const,provider:'CATALOG' as const,
  status:'READY' as const,sha256:preparation.outputSha256,problemIds:[],preparation:{...preparation,sourcePages:[1]}});
it('publishes one exact view with its original, while distinct crops remain distinct',()=>{
  const p=publication(),original={id:'original',kind:'TOPO',provider:'CATALOG',sha256:p.originalSha256,status:'READY'},
    clean=background(),
    ready={id:'native',kind:'TOPO',provider:'ROCKDEV',sha256:p.imageSha256,status:'READY',revisionId:p.revisionId,preparation:clean.preparation,publication:p};
  const views=mediaViews([original,{...original,id:'alias'},clean,ready,{...original,id:'other-crop',sha256:'d'.repeat(64)}]);
  expect(views).toHaveLength(2);expect(views[0]).toMatchObject({processed:{id:'native'},pending:false});
  expect(views[0]!.original?.sha256).toBe(p.originalSha256);
  expect(mediaViews([{...ready,publication:undefined}])).toHaveLength(0);
  expect(mediaViews([original,clean,{...ready,preparation:undefined}])[0]?.processed).toBeUndefined();
});
it('uses typed media independently of rock form and does not renumber for grade changes',()=>{
  const host=record('rock','BOULDER'),route=record('r','ROUTE','rock'),problem=record('p','PROBLEM','rock');
  expect(canHostClimbMedia(host,route)).toBe(true);
  expect(canHostClimbMedia({...host,kind:'CLIFF'},problem)).toBe(true);
  const photo={photoId:uuid(1),drawingId:uuid(2),lines:[{lineId:uuid(3),problemId:'r',revision:1,stableCode:'R001'}]};
  const plan=topoNumberingPlan(host,[photo],[route,problem]);
  expect(plan.photos[0]!.offset).toBe(0);
  expect(topoNumberingPlan(host,[{...photo,lines:photo.lines.map(l=>({...l,revision:500}))}],[{...route,grade:{system:'French',value:'7a'}},problem])).toEqual(plan);
});
it('requires corroboration for automatic matching and exposes weaker possible duplicates',()=>{
  const p={...record('p','PROBLEM','rock'),name:'Same name'};
  const other={...p,id:'q'};
  expect(identityMatches([p,other])[0]?.confidence).toBe('POSSIBLE');
  const climb={schemaVersion:1 as const,ownership:'ROCK' as const,rockId:'rock',sectorId:'sector',areaId:'area',regionId:'region',routeId:null,omissions:[],
    drawings:[{photoId:'photo',photoSha256:'a'.repeat(64),points:[{x:0.1,y:0.2},{x:0.2,y:0.4}]}]};
  expect(identityMatches([{...p,climb},{...other,climb}])[0]?.confidence).toBe('POSSIBLE');
  const media={id:'photo',kind:'PHOTO' as const,status:'READY' as const,sha256:'a'.repeat(64),problemIds:[],preparation:{schemaVersion:1 as const,owner:'ROCKINGEST' as const,
    recipe:'topo-cleanup-v1' as const,sourceId:uuid(90),sourceDocumentId:uuid(91),originalSha256:'b'.repeat(64),outputSha256:'a'.repeat(64),
    sourcePages:[1],cleanupId:uuid(92),verificationId:uuid(93),outcome:'CLEANED' as const,reason:'Verified cleanup',lineMatchingSha256:'c'.repeat(64)}};
  expect(identityMatches([{...p,climb,media:[media]},{...other,climb}])[0]?.confidence).toBe('CORROBORATED');
  const differentFinish={...climb,drawings:[...climb.drawings,{...climb.drawings[0]!,points:[{x:.3,y:.4},{x:.8,y:.2}]}]};
  expect(identityMatches([{...p,climb,media:[media]},{...other,climb:differentFinish}])[0]?.confidence).toBe('POSSIBLE');
  expect(identityMatches([{...p,climb},{...other,climb:{...climb,drawings:climb.drawings.map(d=>({...d,photoSha256:'b'.repeat(64)}))}}])[0]?.confidence).toBe('POSSIBLE');
});
it('makes source resolution and aggregate ratings unavailable to ordinary writers',()=>{
  const human=record('p','PROBLEM');
  expect(()=>newHumanRecord({...human,sourceResolution:{unresolved:[]}})).toThrow();
  expect(()=>edit(newHumanRecord(human),{ratings:{}})).toThrow();
  const current=aggregateVotes([1,2,3,4,5].map(n=>vote(n)),'FONT');
  const withdrawn=aggregateVotes([vote(1),{...vote(1),revision:2,eventId:uuid(88),operation:'WITHDRAW',grade:null,quality:null}], 'FONT',current);
  expect(withdrawn).toMatchObject({grade:null,quality:null,gradeEverEstablished:true});
});

it('derives the legend from publication bindings and current facts even without a provider snapshot',()=>{
  const p=publication(),problem={...record('problem','PROBLEM'),media:[background()]},route=record('route','ROUTE');
  const media={id:'native',assetId:'native',kind:'TOPO' as const,provider:'ROCKDEV' as const,revision:1,versionId:p.revisionId,
    problemIds:p.expectedClimbIds,status:'READY' as const,sha256:p.imageSha256,byteSize:10,mimeType:'image/png',publication:p};
  const before=publishedMedia([media],new Map([[problem.id,problem],[route.id,route]]))[0]!;
  expect(before.presentation?.routes.map(r=>[r.problemId,r.number])).toEqual([['problem',1],['route',2]]);
  const changed={...problem,name:'Corrected name',grade:{system:'Font',value:'7A'}};
  const after=publishedMedia([media],new Map([[problem.id,changed],[route.id,route]]))[0]!;
  expect(after.sha256).toBe(before.sha256);expect(after.presentation?.routes[0]).toMatchObject({name:'Corrected name',grade:'7A',number:1});
});

it('groups linked parking once at each active ancestor for both consumers',()=>{
  const records=[record('reg','REGION'),record('area','AREA','reg'),record('one','SECTOR','area'),record('two','SECTOR','area'),
    record('rock','BOULDER','one'),{...record('parking','PARKING','reg'),sectorIds:['one','two']}];
  const index=new ClimbingExplorerIndex(records.map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),new Map(),'1');
  for(const id of ['reg','area','one','two','rock'])expect(index.item(id)?.view?.access.map(r=>r.id)).toEqual(['parking']);
});

it('preserves complete large collections in details and sends lightweight browse rows',()=>{
  const rock=record('host','BOULDER');
  const index=new ClimbingExplorerIndex([{record:rock,updatedAt:'2026-11-17T12:00:00Z'}],new Map(),'view');
  const view=index.item(rock.id)!.view!;
  const children=Array.from({length:6001},(_,i)=>({id:'climb-'+i,kind:'PROBLEM' as const,name:'Climb '+i,grade:null}));
  expect(RecordViewV2Schema.parse({...view,children}).children).toHaveLength(6001);
  expect(index.page({}).items[0]).not.toHaveProperty('view');
  expect(index.snapshot({}).items[0]?.view?.record.id).toBe(rock.id);
});

it('requires independent proof on the exact background, even for an orphan native crop',()=>{
  const p=publication(),problem=record('problem','PROBLEM'),route=record('route','ROUTE'),photo=background();
  const native={...p,preparationEvidenceId:null,originalSha256:p.photoSha256};
  const resolve=(photos:ClimbingRecord['media'],publication=native as typeof p)=>publishedMedia([{
    id:'drawing',assetId:'drawing',kind:'TOPO',provider:'ROCKDEV',revision:1,versionId:p.revisionId,
    problemIds:p.expectedClimbIds,status:'READY',sha256:p.imageSha256,publication,preparation:photo.preparation,
  }],new Map([[problem.id,{...problem,media:photos}],[route.id,route]]));
  for(const candidate of [[],[{...photo,provider:'ROCKDEV'}],[{...photo,status:'ARCHIVED'}],[{...photo,status:'PENDING'}],
    [{...photo,preparation:undefined}],[{...photo,sha256:'f'.repeat(64)}],
    [{...photo,preparation:{...photo.preparation,outputSha256:'f'.repeat(64)}}],
    [{...photo,preparation:{...photo.preparation,outcome:'ORIGINAL_PRESERVED'}}],
    [{...photo,preparation:{...photo.preparation,verificationId:''}}]] as ClimbingRecord['media'][])
    expect(resolve(candidate)).toEqual([]);
  expect(resolve([photo],{...p,preparationEvidenceId:uuid(98)})).toEqual([]);
  expect(resolve([photo],{...p,originalSha256:'e'.repeat(64)})).toEqual([]);
  expect(resolve([photo])).toMatchObject([{publication:p,preparation:photo.preparation}]);
  expect(resolve([{...photo,preparation:{...photo.preparation,outcome:'ALREADY_CLEAN'}}])).toHaveLength(1);
});

it('projects only eligible drawings into both public media lists and the embedded record, preserving the stored revision',()=>{
  const p=publication(),host=record('host','BOULDER'),problem=record('problem','PROBLEM','host'),route=record('route','ROUTE','host');
  host.media=[{id:'native',assetId:'native',kind:'TOPO',provider:'ROCKDEV',revision:1,versionId:p.revisionId,
    problemIds:p.expectedClimbIds,status:'READY',sha256:p.imageSha256,byteSize:10,mimeType:'image/png',publication:p}];
  const index=(photos:ClimbingRecord['media'])=>new ClimbingExplorerIndex([host,{...problem,media:photos},route]
    .map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),new Map(),'1');
  const absent=index([]);
  expect(absent.media(p.imageSha256)).toBeNull();
  const missing=absent.item('host')!;
  expect([missing.media,missing.view!.media,missing.view!.record.media]).toEqual([[],[],[]]);
  expect(host.media[0]?.publication).toEqual(p);
  const current=index([background()]);
  expect(current.media(p.imageSha256)?.assetId).toBe('native');
  const approved=current.item('host')!;
  for(const list of [approved.media,approved.view!.media,approved.view!.record.media])
    expect(list.find(m=>m.id==='native')?.preparation?.verificationId).toBe(p.preparationEvidenceId);
});

it('carries printed labels and exact trace geometry on the verified guide detail only',()=>{
  const p=publication(),photo=background(),host=record('stone','BOULDER','sector'),sector=record('sector','SECTOR')
  const points=[{x:.2,y:.7},{x:.3,y:.4}]
  const problem={...record('problem','PROBLEM',host.id),printedLabel:'7',media:[photo],
    climb:{schemaVersion:1 as const,ownership:'ROCK' as const,rockId:'stone',sectorId:'sector',areaId:'area',regionId:'region',routeId:null,omissions:[],
      drawings:[{photoId:photo.id,photoSha256:p.photoSha256,points}]}}
  const route=record('route','ROUTE',host.id)
  sector.media=[{id:'native',assetId:'native',kind:'TOPO',provider:'ROCKDEV',revision:1,versionId:p.revisionId,
    problemIds:p.expectedClimbIds,status:'READY',sha256:p.imageSha256,byteSize:10,mimeType:'image/png',publication:p}]
  const read=()=>new ClimbingExplorerIndex([sector,host,problem,route].map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),new Map(),'1')
  const current=read()
  for(const id of ['problem','stone'])expect(current.item(id)?.details.guideLayers).toMatchObject([
    {imageSha256:p.imageSha256,revisionId:'revision',lines:[{climbId:'problem',label:'7',points}]}])
  expect(current.page({}).items.every(i=>!i.details.guideLayers)).toBe(true)
  problem.climb.drawings[0]!.photoSha256='f'.repeat(64)
  expect(read().item('stone')?.details.guideLayers).toBeUndefined()
})

it('publishes the authenticated original only with its current native drawing, independently of other guide scans',()=>{
  const base=publication(),p={...base,preparationEvidenceId:null,originalSha256:base.photoSha256}
  const view={id:p.viewId,originalSha256:p.photoSha256,processing:'READY' as const}
  const camera={id:p.viewId,assetId:p.viewId,revision:1,provider:'ROCKDEV' as const,kind:'PHOTO' as const,
    imageView:{...view,role:'ORIGINAL' as const},sha256:p.photoSha256,mimeType:'image/jpeg',byteSize:123,status:'READY' as const,problemIds:[]}
  const drawing={...camera,id:'drawing',assetId:'drawing',versionId:p.revisionId,kind:'TOPO' as const,publication:p,
    imageView:{...view,role:'PROCESSED' as const},sha256:p.imageSha256,mimeType:'image/png',problemIds:p.expectedClimbIds}
  const host=record('host','BOULDER'),problem=record('problem','PROBLEM','host'),route=record('route','ROUTE','host')
  const guide={...background(),preparation:undefined,sha256:'f'.repeat(64)}
  const other={...drawing,id:'scan',assetId:'scan',sha256:'e'.repeat(64),imageView:{...drawing.imageView,id:guide.id,originalSha256:guide.sha256},
    publication:{...p,viewId:guide.id,imageSha256:'e'.repeat(64),originalSha256:guide.sha256,photoSha256:guide.sha256}}
  const index=(originals:Map<string,string>,media:ClimbingRecord['media']=[camera,drawing,guide,other])=>
    new ClimbingExplorerIndex([{...host,media},problem,route].map(record=>({record,updatedAt:'2026-11-17T00:00:00Z'})),new Map(),'1',originals)
  const proof=new Map([[camera.id,camera.sha256]])
  const live=index(proof)
  const copy={...camera,id:'old-guide',assetId:'old-guide',sha256:guide.sha256,imageView:{...camera.imageView,id:'old-guide',originalSha256:guide.sha256}}
  expect(index(proof,[camera,copy]).item('host')!.details.uploadedPhotos).toEqual([{id:camera.id,sha256:camera.sha256}])
  expect(index(new Map(),[copy]).item('host')!.details.uploadedPhotos).toEqual([])
  for(const id of ['host','problem','route']){
    const entry=live.item(id)!
    expect(entry.media.some(m=>m.id===camera.id)).toBe(true)
    expect(entry.media.filter(m=>m.kind==='TOPO').map(m=>m.id)).toEqual([drawing.id])
    expect(entry.media.find(m=>m.id===drawing.id)?.preparation).toBeUndefined()
    expect(entry.details.originalPhotoTopos).toEqual([{photoId:p.viewId,documentId:drawing.id,revisionId:p.revisionId,
      imageSha256:p.imageSha256,photoSha256:p.photoSha256}])
  }
  expect(live.media(p.imageSha256)?.assetId).toBe(drawing.id)
  expect(live.media(other.sha256)).toBeNull()
  expect(()=>index(proof,[camera,{...drawing,versionId:'stale'}])).toThrow('A topo image and its typed publication must be committed together')
  for(const missing of [index(new Map()),index(new Map([[camera.id,guide.sha256]])),index(proof,[drawing]),
    index(proof,[camera,drawing,{...guide,sha256:camera.sha256}]),
    index(proof,[camera,{...drawing,publication:{...p,viewId:'another'}}])]){
    expect(missing.media(p.imageSha256)).toBeNull()
    expect(missing.item('host')!.details.originalPhotoTopos).toBeUndefined()
  }
})
