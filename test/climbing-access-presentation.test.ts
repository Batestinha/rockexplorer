import {describe,it,expect} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {approachGeometry} from '../src/climbing/access-presentation.js';
import {computeApproachTerminal} from '../src/climbing/approach-terminal.js';

const record=(id:string,kind:ClimbingRecord['kind'],extra:Partial<ClimbingRecord>={})=>ClimbingRecordSchema.parse({
  id,kind,revision:1,name:id,description:'',parentId:null,visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,horizontalUncertaintyMetres:null,precision:'UNKNOWN',evidenceIds:[]},sources:[],
  characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra,
});
describe('canonical approach presentation',()=>{
  it('clips a shared authored path to each complete approach’s own sector',()=>{
    const footprint=(left:number)=>({type:'Polygon' as const,coordinates:[[[left,0],[left+1,0],[left+1,1],[left,1],[left,0]] as [number,number][]]});
    const first=record('first','SECTOR'),second=record('second','SECTOR');
    first.spatial.footprint=footprint(2);second.spatial.footprint=footprint(4);
    const segment=record('shared','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0.5],[6,0.5]]}});
    const graph=new Map([first,second,segment].map(r=>[r.id,r]));
    for(const [sector,end] of [['first',2],['second',4]] as const){
      const computed=computeApproachTerminal([segment.line!.coordinates],graph.get(sector)!.spatial.footprint!,{trails:[]});
      const approach=record('approach-'+sector,'APPROACH',{sectorId:sector,segmentIds:['shared'],
        approachTerminal:{...computed.terminal,extensionId:null,outlineSha256:'a'.repeat(64)}});
      expect(computed.terminal.outcome).toBe('CROSSED');
      expect(approachGeometry(approach,graph)?.coordinates.at(-1)).toEqual([end,0.5]);
    }
    expect(segment.line!.coordinates.at(-1)).toEqual([6,0.5]);
  });
  it('draws the stored line only: no straight connector to a border the owner has not reached',()=>{
    const owner=record('owner','SECTOR');owner.spatial.footprint={type:'Polygon',coordinates:[[[2,0],[3,0],[3,1],[2,1],[2,0]]]};
    const segment=record('short','PATH_SEGMENT',{line:{type:'LineString',coordinates:[[0,0.5],[1,0.5]]}});
    const approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:['short'],
      approachTerminal:{outcome:'UNREACHED',cut:null,extensionId:null,route:null,gapMetres:111_000,outlineSha256:'b'.repeat(64)}});
    expect(approachGeometry(approach,new Map([owner,segment].map(r=>[r.id,r])))?.coordinates).toEqual([[0,0.5],[1,0.5]]);
  });
  it('does not resolve a complete approach through hidden or missing shared references',()=>{
    const owner=record('owner','SECTOR'),approach=record('approach','APPROACH',{sectorId:'owner',segmentIds:['hidden']});
    expect(approachGeometry(approach,new Map([[owner.id,owner]]))).toBeNull();
  });
});
