import {describe,expect,it} from 'vitest';
import {ClimbingEditorBrowseIndex} from '../src/climbing/editor-browse.js';
import {editorMembership,editorOutlines,editorOverlay} from '../src/climbing/editor-scope.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';

function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],establishment:[],
    grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}

describe('editor pending review',()=>{
  it('keeps the viewer snapshot public and the active editor snapshot open to pending records',()=>{
    expect(editorMembership(false)).toBe('readable_ids');
    expect(editorMembership(true)).toBe('editor_readable_ids');
    expect(editorMembership('live')).toBe('editor_outline_ids');
    expect(editorOverlay(false)).toBe(false);
    expect(editorOverlay('live')).toBe(true);
    expect(editorOutlines(false)).toBe(false);
    expect(editorOutlines(true)).toBe(true);
    expect(editorOutlines('live')).toBe('pending');
  });
  it('lists a pending record on the active inventory and can show only those records',()=>{
    const pending=ClimbingRecordSchema.parse({...record('pending','BOULDER','sector'),name:'Pending boulder',review:'PENDING'});
    const records=[record('region','REGION'),record('area','AREA','region'),record('sector','SECTOR','area'),pending,record('public','BOULDER','sector')];
    const browse=new ClimbingEditorBrowseIndex(new ClimbingExplorerIndex(records.map(row=>({record:row,updatedAt:'2026-11-24T00:00:00.000Z'})),new Map(),'review'));
    const active=browse.nodes({archive:'ACTIVE',limit:50});
    expect(active.find(node=>node.name==='Pending boulder')).toMatchObject({pendingReview:true,archiveState:'ACTIVE'});
    expect(active.find(node=>node.name==='public')?.pendingReview).toBeUndefined();
    const only=browse.nodes({archive:'ACTIVE',pendingReview:true,limit:50}).map(node=>node.name);
    expect(only).toEqual(expect.arrayContaining(['region','area','sector','Pending boulder']));
    expect(only).not.toContain('public');
  });
});
