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
    expect(same.filter(item=>item.kind==='area')).toHaveLength(2);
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
    const item=find(sourcePlaceTree([empty]),'Vazio');
    expect(item.position!.coordinates).toEqual([-9,38]);expect(item.footprint).toEqual(shape);expect(item.boulderCount).toBe(0);
  });
  it('draws a place with only a position around that position, so every application shows the same',()=>{
    const item=find(sourcePlaceTree([place('a','s','sector','So ponto',undefined,[-9,38])]),'So ponto');
    expect((item.footprint as any).type).toBe('Polygon');expect(item.boulderCount).toBe(0);
    expect(find(sourcePlaceTree([place('a','s','sector','Sem nada')]),'Sem nada').footprint).toBeNull();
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
  it('lets a stray boulder join a sector within distance, whose area and region it then shares',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','s','sector','S','x'),place('a','b','boulder','Held','s',[-9,38]),
      place('b','o','boulder','Stray',undefined,[-9.0005,38])]);
    expect(find(tree,'Stray').parentId).toBe(find(tree,'S').id);
    expect(tree.filter(item=>item.auto)).toHaveLength(0);
  });
  it('gives a stray boulder with nothing in reach its own sector, area and region, never leaving it without',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','s','sector','S','x'),place('a','b','boulder','Held','s',[-9,38]),
      place('b','o','boulder','Far',undefined,[-7,41]),place('c','n','boulder','No position')]);
    for(const name of ['Far','No position']){
      const sector=tree.find(item=>item.id===find(tree,name).parentId)!,area=tree.find(item=>item.id===sector.parentId)!,region=tree.find(item=>item.id===area.parentId)!;
      expect([sector.kind,area.kind,region.kind]).toEqual(['sector','area','region']);
      expect([sector.auto,area.auto,region.auto]).toEqual([true,true,true]);
      expect(sector.stage).toBe('DEVELOPMENT_ADVANCED');
    }
    expect(find(tree,'Far').parentId).not.toBe(find(tree,'No position').parentId);
  });
  it('merges created containers by distance, but never places a source states',()=>{
    const together=sourcePlaceTree([place('a','one','boulder','One',undefined,[-7,41]),place('b','two','boulder','Two',undefined,[-7.0005,41])]);
    expect(find(together,'One').parentId).toBe(find(together,'Two').parentId);
    expect(together.filter(item=>item.kind==='sector')).toHaveLength(1);
    const apart=sourcePlaceTree([place('a','s1','sector','Stated One',undefined,[-7,41]),place('b','s2','sector','Stated Two',undefined,[-7.0002,41])]);
    expect(apart.filter(item=>item.kind==='sector').map(item=>item.name).sort()).toEqual(['Stated One','Stated Two']);
    const areaOf=(name:string)=>apart.find(item=>item.id===find(apart,name).parentId)!;
    expect(areaOf('Stated One').id).toBe(areaOf('Stated Two').id);expect(areaOf('Stated One').auto).toBe(true);
  });
  it('keeps a marker inside its outline when a neighbour takes the middle of its ground',()=>{
    const ring3=[place('a','r','region','R'),place('a','x','area','X','r'),place('a','u','sector','Round','x'),place('a','c','sector','Core','x'),
      ...[[-9.001,38],[-9,38.001],[-8.999,38],[-9,37.999]].map((at,i)=>place('a','u'+i,'boulder','Round'+i,'u',at as [number,number])),
      ...[[-9.0001,38],[-8.9999,38],[-9,38.0001],[-9,37.9999]].map((at,i)=>place('a','c'+i,'boulder','Core'+i,'c',at as [number,number]))];
    const tree=sourcePlaceTree(ring3),round=find(tree,'Round'),r=(round.footprint as any).coordinates[0] as number[][],at=round.position!.coordinates;
    let c=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i]!,b=r[j]!;if((a[1]!>at[1])!==(b[1]!>at[1])&&at[0]<(b[0]!-a[0]!)*(at[1]-a[1]!)/(b[1]!-a[1]!)+a[0]!)c=!c;}
    expect(c).toBe(true);
  });
  it('keeps a boulder directly in an area in that area, under a sector made for it',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r',[-9,38]),place('a','b','boulder','In Area','x',[-9,38])]);
    const sector=tree.find(item=>item.id===find(tree,'In Area').parentId)!;
    expect(sector.kind).toBe('sector');expect(sector.auto).toBe(true);expect(sector.parentId).toBe(find(tree,'X').id);
  });
  it('names a created place from what it is told, and keeps its identity when another boulder joins',()=>{
    const first=place('a','one','boulder','One',undefined,[-7,41]),later=place('b','two','boulder','Two',undefined,[-7.0005,41]);
    const alone=sourcePlaceTree([first]),sectorId=find(alone,'One').parentId!,areaId=alone.find(item=>item.id===sectorId)!.parentId!;
    const named=sourcePlaceTree([first,later],{autoNames:new Map([[areaId,'Vila']])});
    expect(find(named,'One').parentId).toBe(sectorId);expect(named.find(item=>item.id===areaId)!.name).toBe('Vila');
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
  it('sends what is under a heading joining other sectors to the nearest of them, whatever the spelling',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),
      place('a','h','sector','ONE, TWÖ & Three','x'),place('a','b1','boulder','Near One','h',[-9,38]),place('a','b2','boulder','Near Two','h',[-9.01,38]),place('a','l','problem','Direct','h'),
      place('b','r','region','R'),place('b','x','area','X','r'),place('b','s1','sector','One','x'),place('b','o','boulder','At One','s1',[-9.0001,38]),
      place('b','s2','sector','Two','x'),place('b','t','boulder','At Two','s2',[-9.0101,38]),place('b','s3','sector','Three','x'),place('b','e','boulder','At Three','s3',[-9.05,38])]);
    expect(tree.find(item=>item.kind==='sector'&&item.name.includes('&'))).toBeUndefined();
    expect(find(tree,'Near One').parentId).toBe(find(tree,'One').id);expect(find(tree,'Near Two').parentId).toBe(find(tree,'Two').id);
    expect(tree.filter(item=>item.kind==='sector')).toHaveLength(3);
    expect(find(tree,'Direct').parentId).toBe(find(tree,'One').id);
    expect(find(tree,'One').subjects).toContainEqual({sourceId:'a',subjectId:'h'});
    expect(find(tree,'One').boulderCount).toBe(2);
  });
  it('keeps a heading that names something no sector is called, and a comma inside an ordinary name',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','h','sector','One & Nowhere','x'),place('a','s','sector','One','x'),place('a','b','boulder','B','h',[-9,38])]);
    expect(find(tree,'One & Nowhere').kind).toBe('sector');expect(find(tree,'B').parentId).toBe(find(tree,'One & Nowhere').id);
  });
  it('treats case, accents and punctuation as one spelling of a sector',()=>{
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','s','sector','Satã - Satã','x'),place('b','r','region','R'),place('b','x','area','X','r'),place('b','s','sector','SATA SATA','x')]);
    expect(tree.filter(item=>item.kind==='sector')).toHaveLength(1);
  });
  it('keeps a rough boulder from stretching a place that has boulders located well, and says which are rough',()=>{
    const rough=(subject:string,name:string,at:[number,number],parent:string,metres:number)=>{const made=place('a',subject,'boulder',name,parent,at);(made.facts as any[]).find(f=>f.field==='spatial_observation').value.positionalUncertainty={horizontalMetres:metres};return made;};
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','s','sector','S','x'),place('a','e','sector','All Rough','x'),
      rough('b1','Good One',[-9,38],'s',10),rough('b2','Good Two',[-9.0005,38],'s',10),rough('b3','Rough','s' as any && [-9.05,38] as any,'s',3000),rough('b4','Only Rough',[-8.5,38],'e',3000)]);
    const sector=find(tree,'S'),west=Math.min(...(sector.footprint as any).coordinates[0].map((p:number[])=>p[0]));
    expect(west).toBeGreaterThan(-9.002);expect(sector.boulderCount).toBe(3);
    expect(sector.position!.coordinates[0]).toBeCloseTo(-9.00025,4);
    expect(find(tree,'Rough').approximate).toBe(true);expect(find(tree,'Good One').approximate).toBe(false);
    expect(sector.approximate).toBe(false);expect(find(tree,'All Rough').approximate).toBe(true);
  });
  it('treats a printed coordinate as located well',()=>{
    const printed=place('a','p','boulder','Printed',undefined,[-9,38]);const fact=(printed.facts as any[]).find(f=>f.field==='spatial_observation');fact.value.positionalUncertainty=null;fact.value.raw={basis:'printed_coordinates'};
    expect(find(sourcePlaceTree([printed]),'Printed').approximate).toBe(false);
  });
  it('makes overlapping outlines give way, without moving anything between places',()=>{
    const boulders=(prefix:string,parent:string,from:number)=>[0,1,2].flatMap(i=>[0,1,2].map(j=>place('a',`${prefix}${i}${j}`,'boulder',`${prefix}${i}${j}`,parent,[from+i*.0004,38+j*.0004])));
    const tree=sourcePlaceTree([place('a','r','region','R'),place('a','x','area','X','r'),place('a','s1','sector','West','x'),place('a','s2','sector','East','x'),
      ...boulders('w','s1',-9),...boulders('e','s2',-8.9994),place('a','lone','sector','Far','x'),place('a','z','boulder','Far Rock','lone',[-8.9,38])]);
    const ring=(name:string)=>(find(tree,name).footprint as any).coordinates[0] as number[][];
    const inside=(r:number[][],x:number,y:number)=>{let c=false;for(let i=0,j=r.length-1;i<r.length;j=i++){const a=r[i]!,b=r[j]!;if((a[1]!>y)!==(b[1]!>y)&&x<(b[0]!-a[0]!)*(y-a[1]!)/(b[1]!-a[1]!)+a[0]!)c=!c;}return c;};
    let both=0;for(let x=-9.001;x<-8.997;x+=.00005)for(let y=37.999;y<38.002;y+=.00005)if(inside(ring('West'),x,y)&&inside(ring('East'),x,y))both++;
    expect(both).toBeLessThan(6);
    expect(find(tree,'w00').parentId).toBe(find(tree,'West').id);expect(find(tree,'e22').parentId).toBe(find(tree,'East').id);
    expect(ring('Far').length).toBeGreaterThan(8);
    for(const name of ['West','East','Far']){const at=find(tree,name).position!.coordinates;expect(inside(ring(name),at[0],at[1]),name).toBe(true);}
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
