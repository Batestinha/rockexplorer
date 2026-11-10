import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {projectAccess} from '../src/climbing/access-projection.js';
import {ApproachRecordV3Schema} from '../src/climbing/access-v3.js';

const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const record=(rid:string,kind:ClimbingRecord['kind'],extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({id:rid,revision:1,kind,name:rid,description:'',parentId:null,
  visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
describe('access records carry the stored end (1.13.50, for Rockdev)',()=>{
  const sector=record(id(1),'SECTOR',{parentId:id(9),spatial:{point:null,footprint:{type:'Polygon',coordinates:[[[0.002,0],[0.003,0],[0.003,0.001],[0.002,0.001],[0.002,0]]]},precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]}});
  const area=record(id(9),'AREA',{parentId:id(10)}),region=record(id(10),'REGION');
  const authored=record(id(2),'PATH_SEGMENT',{parentId:id(9),line:{type:'LineString',coordinates:[[0,0.0005],[0.0019,0.0005]]}});
  const extension=record(id(3),'PATH_SEGMENT',{parentId:id(9),generated:true,line:{type:'LineString',coordinates:[[0.0019,0.0005],[0.002,0.0005]]}});
  const approach=record(id(4),'APPROACH',{parentId:id(9),sectorId:id(1),segmentIds:[id(2),id(3)],
    approachTerminal:{outcome:'EXTENDED',cut:null,extensionId:id(3),route:'FREE',gapMetres:11,outlineSha256:'e'.repeat(64)}});
  it('presents the stored line, the terminal, and which segment the owner generated',()=>{
    const {approaches}=projectAccess([region,area,sector,authored,extension,approach]);
    const path=approaches[0]!.paths[0]!;
    expect(path.presentedCoordinates!.at(-1)).toEqual([0.002,0.0005]);
    expect(path.terminal).toMatchObject({outcome:'EXTENDED',extensionId:id(3)});
    expect(approaches[0]!.segments.find(s=>s.segmentId===id(3))!.generated).toBe(true);
    expect(approaches[0]!.segments.find(s=>s.segmentId===id(2))!.generated).toBe(false);
  });
  it('keeps parsing records saved before these fields (offline snapshots)',()=>{
    const {approaches}=projectAccess([region,area,sector,authored,extension,approach]);
    const old=structuredClone(approaches[0]!) as Record<string,unknown> & {paths:Record<string,unknown>[];segments:Record<string,unknown>[]};
    for(const p of old.paths){delete p.presentedCoordinates;delete p.terminal;}for(const s of old.segments)delete s.generated;
    expect(()=>ApproachRecordV3Schema.parse(old)).not.toThrow();
  });
});
