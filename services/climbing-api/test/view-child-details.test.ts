import {describe,it,expect} from 'vitest';
import {applyViewChildDetails,viewChildDetailsEnabled} from '../src/view-child-details.js';
import {ClimbingExplorerIndex} from '../../../dist/climbing/explorer.js';
import {ClimbingRecordSchema,type ClimbingRecord} from '../../../dist/climbing/model.js';

// Core 2.7.0 (user 2026-11-20): every topo row shows its climb's grade, description, characteristics and route facts; the
// owner sends a child's description, characteristics and equipment condition only once every reader accepts them.
const record=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Partial<ClimbingRecord>={}):ClimbingRecord=>ClimbingRecordSchema.parse({id,revision:1,kind,parentId,
  name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
  spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],
  establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const view=()=>new ClimbingExplorerIndex([record('cliff','CLIFF',null),record('route','ROUTE','cliff',{description:'Follow the crack.',
  information:{schemaVersion:1 as const,equipment:[{id:'b',text:'Rusty bolts',component:'BOLTS',condition:'CORRODED'}]}})].map(r=>({record:r,updatedAt:'2026-11-20T00:00:00Z'})),new Map(),'1').item('cliff')!.view!;
describe('climb row details in record views',()=>{
  it('stays off until the readers are checked, and names who checked',()=>{
    expect(viewChildDetailsEnabled({})).toBe(false);
    expect(viewChildDetailsEnabled({CLIMBING_VIEW_CHILD_DETAILS:'on:readers-checked:e7@2026-11-27'})).toBe(true);
    expect(()=>viewChildDetailsEnabled({CLIMBING_VIEW_CHILD_DETAILS:'on'})).toThrow(/readers-checked/u);
  });
  it('lists a child climb\'s description and equipment condition only while on',()=>{
    try{
      expect(applyViewChildDetails({CLIMBING_VIEW_CHILD_DETAILS:'on:readers-checked:test'})).toBe(true);
      expect(view().children[0]).toMatchObject({id:'route',description:'Follow the crack.',equipment:[{component:'BOLTS',condition:'CORRODED'}]});
      applyViewChildDetails({});
      expect(view().children[0]).not.toHaveProperty('description');expect(view().children[0]).not.toHaveProperty('equipment');
    }finally{applyViewChildDetails({});}
  });
});
