import {describe,it,expect} from 'vitest';
import {applyPlaceCommand} from '../src/climbing/place-command-state.js';
import {newHumanRecord,resolveRecordState,type RecordState} from '../src/climbing/record-state.js';
import {learningSupport} from '../src/climbing/learning.js';
import type {ClimbingRecord} from '../src/climbing/model.js';
const mutationId='17171717-1717-4171-8171-171717171717',time=Date.parse('2026-11-06T09:00:00Z');
const record=(id='boulder',kind:ClimbingRecord['kind']='BOULDER'):ClimbingRecord=>({id,revision:1,kind,name:id,description:'',
  parentId:kind==='BOULDER'?'sector':null,stage:'SCOUTED',visibility:'PUBLIC',generated:false,
  spatial:{point:{type:'Point',coordinates:[-8,40]},footprint:null,horizontalUncertaintyMetres:100,precision:'APPROXIMATE',evidenceIds:[]},
  sources:[],characteristics:[],establishment:[],media:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
const context=(states:RecordState[]=[])=>({mutationId,actorId:'editor',recordedAt:time,evidenceId:'field:stage',
  records:new Map(states.map(s=>[s.record.id,s]))});
describe('owner place commands',()=>{
  it('turns an explicit advanced physical decision into independent area evidence with the actual uncertainty',()=>{
    const before=newHumanRecord({...record(),generated:true}),next=applyPlaceCommand(before,
      {operation:'STAGE',id:'boulder',expectedRevision:1,stage:'DEVELOPMENT_ADVANCED',observedAt:null},context());
    expect(learningSupport(next.record)).toMatchObject({object:{eligible:false},area:{eligible:true,region:{radiusMetres:100}}});
    expect(next.record.establishment[0]).toMatchObject({origin:'DEVELOPMENT',independent:true,scannerDerived:false});
    expect(()=>applyPlaceCommand(next,{operation:'STAGE',id:'boulder',expectedRevision:2,stage:'BUSTED',observedAt:null},context())).toThrow(/archive/);
    const absent=applyPlaceCommand(next,{operation:'STAGE',id:'boulder',expectedRevision:2,stage:'ARCHIVED',observedAt:null},
      {...context(),recordedAt:time+1,evidenceId:'field:absence'});
    expect(learningSupport(absent.record)).toMatchObject({object:{eligible:false},area:{eligible:false}});
  });
  it('records busting a search area as negative consumption without creating a physical place',()=>{
    const search=newHumanRecord({...record('search','SEARCH_AREA'),stage:'DEVELOPMENT_STARTED',searchArea:{target:'CLIFF'}});
    const next=applyPlaceCommand(search,{operation:'STAGE',id:'search',expectedRevision:1,stage:'BUSTED',observedAt:null},context());
    expect(next.record).toMatchObject({kind:'SEARCH_AREA',stage:'BUSTED',searchArea:{target:'CLIFF',consumption:{outcome:'BUSTED',mutationId}}});
    expect(next.record.establishment).toEqual([]);
  });
  it('does not turn a changed point or unknown accuracy into an independent physical label',()=>{
    const before=applyPlaceCommand(newHumanRecord(record()),{operation:'STAGE',id:'boulder',expectedRevision:1,
      stage:'DEVELOPMENT_ADVANCED',observedAt:null},context());
    const command={operation:'POSITION' as const,id:'boulder',expectedRevision:2,position:{type:'Point' as const,coordinates:[-8.1,40] as [number,number]},
      horizontalUncertaintyMetres:null,method:'MANUAL' as const,observedAt:null};
    const moved=applyPlaceCommand(before,command,context());
    expect(moved.record.spatial).toMatchObject({precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[],measurement:{method:'MANUAL',observedAt:null}});
    expect(learningSupport(moved.record)).toMatchObject({object:{eligible:false},area:{eligible:false}});
    expect(()=>applyPlaceCommand(moved,command,context())).toThrow(/record changed/);
  });
  it('pins human geometry without asserting area-presence evidence',()=>{
    const sector=newHumanRecord({...record('sector','SECTOR'),generated:true});
    const next=applyPlaceCommand(sector,{operation:'GEOMETRY',id:'sector',expectedRevision:1,point:null,
      footprint:{type:'Polygon',coordinates:[[[-8,40],[-8.01,40],[-8.01,40.01],[-8,40]]]}},context());
    expect(next.record).toMatchObject({grouping:{membership:'EXPLICIT'},establishment:[]});
    expect({...resolveRecordState(next),revision:next.record.revision}).toEqual(next.record);
  });
  it('checks the saved parent revision and explicitly releases a pinned member back to grouping',()=>{
    const before=newHumanRecord(record()),parent=newHumanRecord(record('other','SECTOR'));
    const command={operation:'REPARENT' as const,id:'boulder',expectedRevision:1,parentId:'other',expectedParentRevision:1,membership:'EXPLICIT' as const};
    const next=applyPlaceCommand(before,command,context([parent]));
    expect(next.record).toMatchObject({parentId:'other',grouping:{membership:'EXPLICIT'}});
    expect(()=>applyPlaceCommand(before,{...command,expectedParentRevision:0},context([parent]))).toThrow(/selected parent changed/);
    const automatic=applyPlaceCommand(next,{...command,expectedRevision:2,parentId:null,expectedParentRevision:null,membership:'AUTOMATIC'},context());
    expect(automatic.record).toMatchObject({parentId:null,grouping:{membership:'AUTOMATIC'}});
    expect(automatic.corrections).not.toHaveProperty('parentId');
    expect({...resolveRecordState(automatic),revision:automatic.record.revision}).toEqual(automatic.record);
  });
  it('reparents an approach onto a sector by changing the sector it serves, and onto an area by moving it beside that sector',()=>{
    const region=newHumanRecord(record('region','REGION')),area=newHumanRecord({...record('area','AREA'),parentId:'region'});
    const sector=newHumanRecord({...record('sector','SECTOR'),parentId:'area'}),other=newHumanRecord({...record('other','SECTOR'),parentId:'area'});
    const approach=newHumanRecord({...record('walk','APPROACH'),parentId:'area',sectorId:'sector'});
    const graph=context([region,area,sector,other]);
    const served=applyPlaceCommand(approach,{operation:'REPARENT',id:'walk',expectedRevision:1,parentId:'other',expectedParentRevision:1,membership:'EXPLICIT'},graph);
    expect(served.record).toMatchObject({parentId:'area',sectorId:'other'});
    const moved=applyPlaceCommand(served,{operation:'REPARENT',id:'walk',expectedRevision:2,parentId:'region',expectedParentRevision:1,membership:'EXPLICIT'},graph);
    expect(moved.record).toMatchObject({parentId:'region',sectorId:'other'});
    const parking=newHumanRecord({...record('lot','PARKING'),sectorIds:['sector']});
    const linked=applyPlaceCommand(parking,{operation:'REPARENT',id:'lot',expectedRevision:1,parentId:'other',expectedParentRevision:1,membership:'EXPLICIT'},graph);
    expect(linked.record).toMatchObject({parentId:'area',sectorIds:['other','sector']});
  });
});
