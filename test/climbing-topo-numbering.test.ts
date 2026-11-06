import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {topoNumberingPlan} from '../src/climbing/topo-numbering.js';
import {problemCreationRecord} from '../src/climbing/problem-command.js';
import {placeCreationRecord} from '../src/climbing/place-command.js';
import {createPermissions} from '../services/climbing-api/src/editor-policy.js';

describe('shared problem and rendering rules',()=>{
  const place=placeCreationRecord({operation:'CREATE_PLACE',id:randomUUID(),kind:'BOULDER',name:'Boulder',description:'',parentId:'sector',expectedParentRevision:1,
    position:null,horizontalUncertaintyMetres:null,method:'MANUAL',observedAt:null,radiusMetres:null});
  const problem=(name:string)=>problemCreationRecord(randomUUID(),place.id,{mutationId:randomUUID(),problemName:name,
    description:'',characteristics:[],observedAt:new Date().toISOString()});
  it('requires the existing topo author permission and preserves private defaults',()=>{
    const record=problem('New problem');expect(createPermissions(record)).toEqual(['rockdev.topo.draw']);
    expect(record).toMatchObject({visibility:'PRIVATE',parentId:place.id,spatial:{point:null},establishment:[]});
  });
  it('numbers the owner photo order without changing a problem identity when a drawing layer changes',()=>{
    const one=problem('One'),two=problem('Two'),undrawn=problem('Undrawn'),a=randomUUID(),b=randomUUID(),line=randomUUID();
    const ordered={...place,presentation:{mediaOrder:[b,a],numberingRevision:0,numberingPending:false,stableCode:null,photoId:null,documentId:null}};
    const photos=[{photoId:a,drawingId:randomUUID(),lines:[{lineId:line,problemId:one.id,stableCode:'R1',revision:1}]},
      {photoId:b,drawingId:randomUUID(),lines:[{lineId:randomUUID(),problemId:two.id,stableCode:'R2',revision:1}]}];
    const plan=topoNumberingPlan(ordered,photos,[one,two,undrawn]);
    expect(plan.photos.map(photo=>[photo.photoId,photo.offset])).toEqual([[b,0],[a,1]]);expect(plan.undrawn).toEqual([undrawn.id]);
    const changed=topoNumberingPlan({...ordered,revision:999},[{...photos[0]!,lines:[{...photos[0]!.lines[0]!,lineId:randomUUID()}]},photos[1]!],[one,two,undrawn]);
    expect(changed.photos.map(photo=>photo.ownerProblemIds)).toEqual(plan.photos.map(photo=>photo.ownerProblemIds));
    expect(topoNumberingPlan({...ordered,revision:999},photos,[one,two,undrawn])).toEqual(plan);
    expect(()=>topoNumberingPlan(ordered,photos,[two,undrawn])).toThrow(/owner problem/u);
  });
});
