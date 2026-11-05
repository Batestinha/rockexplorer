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
  it('makes one sector of the same name in one area, however far apart two sketches put them',()=>{
    const tree=sourcePlaceTree([place('a','x','area','Area'),place('a','s','sector','KATANA','x'),place('a','b','boulder','B1','s',[-9,38]),
      place('b','x','area','Area',undefined,[-9,38]),place('b','s','sector','Katana','x',[-9.03,38]),place('b','b','boulder','B2','s',[-9.0001,38])]);
    const sectors=tree.filter(item=>item.kind==='sector');
    expect(sectors).toHaveLength(1);expect(sectors[0]!.name).toBe('Katana');expect(sectors[0]!.boulderCount).toBe(2);
    for(const name of ['B1','B2'])expect(find(tree,name).parentId).toBe(sectors[0]!.id);
  });
  it('joins an empty sector to its name in the region, and keeps two with boulders in different areas apart',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r',[-9,38]),place('a','y','area','Y','r',[-9.1,38]),place('a','z','area','Z','r',[-9.2,38]),
      place('a','s1','sector','Caos','x'),place('a','b1','boulder','B1','s1',[-9,38]),
      place('a','s2','sector','Caos','y'),place('a','b2','boulder','B2','s2',[-9.1,38]),
      place('b','s3','sector','Caos','n'),place('b','n','area','Z','r2'),place('b','r2','region','R'),
      place('a','s4','sector','Vazio','x',[-9,38]),place('a','s5','sector','Vazio','z',[-9.2,38])]);
    expect(tree.filter(item=>item.name==='Caos')).toHaveLength(2);
    expect(tree.filter(item=>item.name==='Vazio')).toHaveLength(1);
    const owner=tree.filter(item=>item.name==='Caos').find(item=>item.subjects.length===2)!;
    expect(owner.boulderCount).toBe(1);
  });
  it('keeps the place of the sector holding the boulders when an empty one came first',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r',[-9,38]),place('a','y','area','Y','r',[-9.1,38]),
      place('a','e','sector','Mito','x',[-9,38]),place('b','r','region','R'),place('b','y','area','Y','r'),place('b','s','sector','Mito','y'),place('b','b','boulder','B','s',[-9.1,38])]);
    const sector=find(tree,'Mito');
    expect(find(tree,'B').parentId).toBe(sector.id);
    expect(sector.parentId).toBe(find(tree,'Y').id);
  });
  it('gives what no source places to the nearest place above it, when one is close',()=>{
    const tree=sourcePlaceTree([place('a','r','region','Near',undefined,[-9,38]),place('b','x','area','Lost',undefined,[-9.1,38]),place('c','s','sector','Alone',undefined,[-9.1001,38]),place('d','b','boulder','Stray',undefined,[-9.1002,38]),
      place('e','far','area','Far',undefined,[-1,50])]);
    expect(find(tree,'Lost').parentId).toBe(find(tree,'Near').id);
    expect(find(tree,'Alone').parentId).toBe(find(tree,'Lost').id);
    expect(find(tree,'Stray').parentId).toBe(find(tree,'Alone').id);
    expect(find(tree,'Far').parentId).toBeNull();
  });
  it('reads an empty sector named after an area as that area\'s heading',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','Monte','r',[-9,38]),place('a','h','sector','MONTE','x',[-9,38]),place('a','p','problem','Linha','h'),
      place('a','w','area','Other','r',[-9.1,38]),place('a','s','sector','Other','w',[-9.1,38]),place('a','b','boulder','B','s',[-9.1,38])]);
    expect(tree.filter(item=>item.kind==='sector').map(item=>item.name)).toEqual(['Other']);
    expect(find(tree,'Linha').parentId).toBe(find(tree,'Monte').id);
    expect(find(tree,'Monte').subjects).toContainEqual({sourceId:'a',subjectId:'h'});
  });
  it('gives every place one stage, with or without boulders, and none to what is not a place on the ground',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','A','r'),place('a','s','sector','Vazio','x'),place('a','b','boulder','B','s',[-9,38]),place('a','p','problem','Linha','b'),place('a','l','place','Marco','x')]);
    for(const name of ['R','A','Vazio','B'])expect(find(tree,name).stage).toBe('DEVELOPMENT_ADVANCED');
    for(const name of ['Linha','Marco'])expect(find(tree,name).stage).toBeNull();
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
