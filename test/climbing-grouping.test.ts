import {describe,it,expect} from 'vitest';
import {planGroups,GroupingDistancesSchema,type GroupMember,type GroupContainer} from '../src/climbing/grouping.js';
const member=(id:string,parentId:string|null=null,pinned=false):GroupMember=>({id,parentId,pinned,visibility:'PUBLIC'});
const container=(id:string,automatic=true,name='Sector '+id.slice(0,8)):GroupContainer=>({id,automatic,name,nameComponents:[],visibility:'PUBLIC'});
const identity=(_kind:unknown,members:readonly string[])=>'new:'+members.join(',');
describe('owner geographic grouping',()=>{
  it('joins free connected members to the nearest source without merging source sectors',()=>{
    const members=[member('a','source-a',true),member('b','source-b',true),member('c'),member('d')];
    const containers=[container('source-a',false,'North wall'),container('source-b',false,'South wall')];
    const edges=[{a:'a',b:'b',metres:1},{a:'a',b:'c',metres:30},{a:'b',b:'d',metres:20},{a:'c',b:'d',metres:10}];
    const result=planGroups('SECTOR',members,containers,edges,identity);
    expect(result.groups).toEqual([{id:'source-a',members:['a'],created:false,names:['North wall']},
      {id:'source-b',members:['b','c','d'],created:false,names:['South wall']}]);
    expect(result.retired).toEqual([]);
    expect(planGroups('SECTOR',[...members].reverse(),[...containers].reverse(),[...edges].reverse(),identity)).toEqual(result);
  });
  it('retains the greatest overlap, all authored names and exact successors of a retired group',()=>{
    const members=[member('a','old-a'),member('b','old-b'),member('c','old-b')],containers=[container('old-a',true,'North'),container('old-b',true,'South')];
    const result=planGroups('SECTOR',members,containers,[{a:'a',b:'b',metres:20},{a:'b',b:'c',metres:20}],identity);
    expect(result.groups).toEqual([{id:'old-b',members:['a','b','c'],created:false,names:['South','North']}]);
    expect(result.retired).toEqual([{id:'old-a',successors:['old-b']}]);
  });
  it('preserves a stable identity through a split and never reuses one for two groups',()=>{
    const members=[member('a','old'),member('b','old'),member('c','old')];
    const result=planGroups('AREA',members,[container('old',true,'Bay')],[{a:'b',b:'c',metres:100}],identity);
    expect(result.groups).toEqual([{id:'new:a',members:['a'],created:true,names:['Bay']},
      {id:'old',members:['b','c'],created:false,names:['Bay']}]);
    expect(result.retired).toEqual([]);
  });
  it('does not retire an explicit empty container and rejects malformed or unbounded graphs',()=>{
    expect(planGroups('SECTOR',[],[container('source',false),container('empty')],[],identity).retired).toEqual([{id:'empty',successors:[]}]);
    expect(()=>planGroups('SECTOR',[member('a','missing',true)],[],[],identity)).toThrow(/unavailable/);
    expect(()=>planGroups('SECTOR',[member('a')],[],[{a:'a',b:'absent',metres:1}],identity)).toThrow(/Invalid/);
    expect(()=>planGroups('SECTOR',Array.from({length:10_001},(_,i)=>member('x'+i)),[],[],identity)).toThrow(/bound/);
    expect(()=>GroupingDistancesSchema.parse({sectorMetres:100,areaMetres:50,regionMetres:1000})).toThrow();
  });
  it('keeps public neighbours and their authored group name together',()=>{
    const result=planGroups('SECTOR',[member('first','group'),member('neighbour','group')],[container('group',true,'Beach')],
      [{a:'first',b:'neighbour',metres:1}],identity);
    expect(result.groups).toEqual([{id:'group',members:['first','neighbour'],created:false,names:['Beach']}]);
  });
  it('lets a new neighbour join an existing explicit sector',()=>{
    const result=planGroups('SECTOR',[member('first','sector',true),member('neighbour')],[container('sector',false,'Beach')],
      [{a:'first',b:'neighbour',metres:1}],identity);
    expect(result.groups).toEqual([{id:'sector',members:['first','neighbour'],created:false,names:['Beach']}]);
  });
});
