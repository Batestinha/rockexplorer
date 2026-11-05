import {describe,expect,it} from 'vitest';
import {outlineAround,sourcePlaceTree,type SourceSubjectFacts} from '../src/source-place-tree.js';

let sequence=0;
const place=(sourceId:string,subjectId:string,kind:string,name:string|null,parent?:string,at?:[number,number]):SourceSubjectFacts=>({sourceId,subjectId,facts:[
  ...(name?[{sequence:++sequence,subjectKind:kind,field:'name',value:name}]:[]),
  ...(parent?[{sequence:++sequence,subjectKind:kind,field:'subject_relation',value:{relation:'parent',targetSourceSubjectId:parent}}]:[]),
  ...(at?[{sequence:++sequence,subjectKind:kind,field:'spatial_observation',value:{role:'subject_position',normalized:{geometry:{type:'Point',coordinates:at}},positionalUncertainty:{horizontalMetres:1}}}]:[]),
]});
const find=(tree:ReturnType<typeof sourcePlaceTree>,name:string)=>tree.find(item=>item.name===name)!;

describe('the source place tree',()=>{
  it('makes one region of sources naming it, under which all their areas sit',()=>{
    const tree=sourcePlaceTree([place('a','r','region','Serra Fixa'),place('a','x','area','Area X','r',[-9,38]),
      place('b','r','region','serra fixa'),place('b','y','area','Area Y','r',[-9.1,38])]);
    expect(tree.filter(item=>item.kind==='region')).toHaveLength(1);
    const region=find(tree,'Serra Fixa');
    expect(find(tree,'Area X').parentId).toBe(region.id);expect(find(tree,'Area Y').parentId).toBe(region.id);
    expect(region.subjects).toEqual([{sourceId:'a',subjectId:'r'},{sourceId:'b',subjectId:'r'}]);
  });
  it('keeps regions of one name apart when they are far away, and one source\'s two areas apart',()=>{
    const far=sourcePlaceTree([place('a','r','region','Costa',undefined,[-9,38]),place('b','r','region','Costa',undefined,[-7,41])]);
    expect(far.filter(item=>item.kind==='region')).toHaveLength(2);
    const same=sourcePlaceTree([place('a','x','area','Outeiro',undefined,[-9,38]),place('a','y','area','Outeiro',undefined,[-9,38.001])]);
    expect(same).toHaveLength(2);
  });
  it('merges areas only when close, judged by their boulders rather than a stated point',()=>{
    const tree=sourcePlaceTree([place('a','x','area','Pedra',undefined,[-8,38]),place('a','s','sector','S1','x'),place('a','b','boulder','B1','s',[-9,38]),
      place('b','x','area','Pedra',undefined,[-9.001,38])]);
    expect(tree.filter(item=>item.kind==='area')).toHaveLength(1);
  });
  it('flattens a sector inside a sector to what is above it',()=>{
    const tree=sourcePlaceTree([place('a','x','area','Area'),place('a','o','sector','Outer','x'),place('a','i','sector','Inner','o'),place('a','b','boulder','B','i',[-9,38])]);
    expect(find(tree,'Inner').parentId).toBe(find(tree,'Area').id);
    expect(find(tree,'B').parentId).toBe(find(tree,'Inner').id);
  });
  it('puts every level at the centre of its boulders and draws it around them',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R',undefined,[-1,1]),place('a','x','area','A','r',[-2,2]),place('a','s','sector','S','x',[-3,3]),
      place('a','b1','boulder','B1','s',[-9,38]),place('a','b2','boulder','B2','s',[-9.002,38.002])]);
    for(const name of ['R','A','S']){
      const item=find(tree,name);
      expect(item.position!.coordinates[0]).toBeCloseTo(-9.001,6);expect(item.position!.coordinates[1]).toBeCloseTo(38.001,6);
      expect(item.boulderCount).toBe(2);expect((item.footprint as any).type).toBe('Polygon');
    }
  });
  it('uses a source\'s own position and shape when a place has no boulders',()=>{
    const shape={type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]};
    const empty=place('a','s','sector','Vazio',undefined,[-9,38]);
    (empty.facts as any[]).push({sequence:++sequence,subjectKind:'sector',field:'spatial_observation',value:{role:'boundary',normalized:{geometry:shape}}});
    const item=sourcePlaceTree([empty])[0]!;
    expect(item.position!.coordinates).toEqual([-9,38]);expect(item.footprint).toEqual(shape);expect(item.boulderCount).toBe(0);
  });
  it('draws a place with only a position around that position, so every application shows the same',()=>{
    const item=sourcePlaceTree([place('a','s','sector','So ponto',undefined,[-9,38])])[0]!;
    expect((item.footprint as any).type).toBe('Polygon');expect(item.boulderCount).toBe(0);
    expect(sourcePlaceTree([place('a','s','sector','Sem nada')])[0]!.footprint).toBeNull();
  });
  it('reaches the same tree whatever order the subjects come in',()=>{
    const subjects=[place('a','r','region','R'),place('a','x','area','A','r'),place('a','b','boulder','B','x',[-9,38]),place('b','r','region','R'),place('b','x','area','A','r',[-9,38])];
    expect(sourcePlaceTree([...subjects].reverse())).toEqual(sourcePlaceTree(subjects));
  });
  it('draws a closed outline that holds every boulder by its margin, also for one',()=>{
    const ring=outlineAround([[-9,38]])!.coordinates[0]!;
    expect(ring[0]).toEqual(ring[ring.length-1]);expect(ring.length).toBeGreaterThan(8);
    expect(outlineAround([])).toBeNull();
  });
});
