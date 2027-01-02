import {describe,it,expect} from 'vitest';
import {hugPlane,groupBorderIndex,withGroupExtents,groupBorderFeatures,groupBorderStyle,shownGroupBorders,prepareGroupBorders,GROUP_BORDER_MARGINS,GROUP_BORDER_FADE,type GroupBorder} from '../src/map/group-borders.js';
import {containerFootprintGeoJson,updateContainerFootprints,hierarchyContext} from '../src/map/container-footprints.js';
import {buildMapNodesV1,mapHierarchyExpansion,type HierarchyPlace} from '../src/map/hierarchy.js';
import {placeSelection} from '../src/map/selection-camera.js';
import {containerZoomSteps} from '../src/map/container-zoom.js';

type XY=[number,number];
const inside=(ring:XY[],[x,y]:XY)=>{let hit=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i]!,[xj,yj]=ring[j]!;if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit;}return hit;};
const covers=(border:GroupBorder|undefined,point:XY)=>!!border&&(border.type==='Polygon'?[border.coordinates]:border.coordinates).some(polygon=>inside(polygon[0] as XY[],point));
// About one metre in degrees at 38° north.
const east=(metres:number)=>metres/(111_320*Math.cos(38*Math.PI/180)),north=(metres:number)=>metres/111_320;
const at=(x:number,y:number):XY=>[-9+east(x),38+north(y)];
const place=(placeId:string,kind:HierarchyPlace['kind'],parentPlaceId:string|null,point?:XY):HierarchyPlace=>
  ({placeId,kind,parentPlaceId,name:placeId,...(point?{location:{coordinates:point}}:{})});

describe('ground round a set of points',()=>{
  it('gives one rock a round patch of the margin',()=>{
    const [ring]=hugPlane([[0,0]],12);
    // Read off a grid of a third of the margin: round to within a few decimetres.
    expect(ring!.length).toBeGreaterThan(12);
    expect(Math.max(...ring!.map(([x,y])=>Math.abs(Math.hypot(x,y)-12)))).toBeLessThan(.5);
    expect(hugPlane([],12)).toEqual([]);
  });
  it('joins a row of rocks into one band that stays near them',()=>{
    const rings=hugPlane([[0,0],[40,0],[80,0],[120,0]],12);
    expect(rings).toHaveLength(1);
    expect(inside(rings[0]!,[60,0])).toBe(true);
    expect(inside(rings[0]!,[60,11])).toBe(true);
    expect(inside(rings[0]!,[60,20])).toBe(false);
    expect(inside(rings[0]!,[-20,0])).toBe(false);
  });
  it('follows a crescent and leaves the water it bends round uncovered',()=>{
    // Rocks every ten degrees along a half circle of 200 m, like boulders along a bay.
    const arc=Array.from({length:19},(_,i):XY=>[200*Math.cos(Math.PI*i/18),200*Math.sin(Math.PI*i/18)]);
    const rings=hugPlane(arc,12);
    expect(rings).toHaveLength(1);
    expect(inside(rings[0]!,[0,199])).toBe(true);
    expect(inside(rings[0]!,[0,0])).toBe(false);
    expect(inside(rings[0]!,[0,100])).toBe(false);
  });
  it('keeps two far clusters in one piece, joined by ground as wide as the gap asks',()=>{
    const cluster=(x:number):XY[]=>[[x,0],[x+15,5],[x+5,18],[x+20,20]];
    const rings=hugPlane([...cluster(0),...cluster(600)],12);
    expect(rings).toHaveLength(1);
    expect(inside(rings[0]!,[300,12])).toBe(true);
    // The link is about 580 m long: it is some 70 m wide each side, not a 12 m thread.
    expect(inside(rings[0]!,[300,60])).toBe(true);
    expect(inside(rings[0]!,[300,120])).toBe(false);
  });
  it('fills a cluster without holes',()=>{
    const grid:XY[]=[];for(let x=0;x<5;x++)for(let y=0;y<5;y++)grid.push([x*30,y*30]);
    const rings=hugPlane(grid,12);
    expect(rings).toHaveLength(1);
    expect(inside(rings[0]!,[45,45])).toBe(true);
    expect(inside(rings[0]!,[75,105])).toBe(true);
  });
  it('covers every rock of any scatter, in one piece, quickly',()=>{
    // A fixed pseudo-random sequence: clustered scatters from 2 to 400 rocks, some with exact repeats and rows.
    let seed=20270101;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
    let slowest=0;
    for(let round=0;round<60;round++){
      const count=round<50?2+Math.floor(random()*60):150+Math.floor(random()*250),clusters=1+Math.floor(random()*4),points:XY[]=[];
      for(let i=0;i<count;i++){
        const c=i%clusters,cx=c*(80+random()*400),cy=c*random()*300,spread=10+random()*120;
        points.push(round%7===0?[Math.round(cx+i*5),Math.round(cy)]:[cx+(random()-.5)*spread,cy+(random()-.5)*spread]);
      }
      const started=performance.now(),rings=hugPlane(points,12);slowest=Math.max(slowest,performance.now()-started);
      expect(rings,`round ${round}`).toHaveLength(1);
      for(const point of points)expect(inside(rings[0]!,point),`round ${round} ${point}`).toBe(true);
    }
    // Loose on purpose: it catches a shape that takes seconds, not a busy machine.
    expect(slowest).toBeLessThan(5000);
  });
  it('does not depend on the order or the repetition of the points',()=>{
    const points:XY[]=[[0,0],[35,10],[70,-5],[20,60],[90,40],[90,40]];
    expect(hugPlane([...points].reverse(),12)).toEqual(hugPlane(points,12));
  });
});

describe('borders of sectors, areas and regions',()=>{
  const rocks=(sector:string,origin:number)=>[0,1,2,3].map(i=>place(sector+'-b'+i,'BOULDER',sector,at(origin+i*20,(i%2)*15)));
  const tree=():HierarchyPlace[]=>[place('r','REGION',null),place('a1','AREA','r'),place('a2','AREA','r'),
    place('s1','SECTOR','a1'),place('s2','SECTOR','a1'),place('s3','SECTOR','a2'),place('empty','SECTOR','a2'),
    ...rocks('s1',0),...rocks('s2',300),...rocks('s3',3000),place('lost','BOULDER','empty')];
  it('draws a sector round its placed rocks and nothing round a sector without any',()=>{
    const index=groupBorderIndex(tree());
    expect(covers(index.border('s1'),at(30,8))).toBe(true);
    expect(covers(index.border('s1'),at(30,60))).toBe(false);
    expect(covers(index.border('s1'),at(300,0))).toBe(false);
    expect(index.border('empty')).toBeUndefined();
    expect(index.bounds('empty')).toBeUndefined();
    expect([index.placed('s1'),index.placed('empty'),index.placed('a1'),index.placed('r')]).toEqual([4,0,8,12]);
    expect(index.border('s1-b0')).toBeUndefined();
  });
  it('wraps an area round its sectors and a region round its areas',()=>{
    const index=groupBorderIndex(tree()),area=index.border('a1'),region=index.border('r');
    for(const sector of ['s1','s2']){
      const shape=index.border(sector)!;
      for(const corner of shape.coordinates[0] as XY[])expect(covers(area,[corner[0],corner[1]])||covers(area,[corner[0]+1e-7,corner[1]])).toBe(true);
    }
    // Between the two sectors the area is ground; well off their line it is not.
    expect(covers(area,at(180,8))).toBe(true);
    expect(covers(area,at(180,150))).toBe(false);
    expect(covers(area,at(3000,0))).toBe(false);
    expect(covers(region,at(180,8))).toBe(true);
    expect(covers(region,at(3030,8))).toBe(true);
    expect(covers(region,at(1600,8))).toBe(true);
    expect(covers(region,at(1600,900))).toBe(false);
    expect(index.bounds('r')![0]).toBeCloseTo(-9,6);
  });
  it('stands further off at each wider level',()=>{
    const index=groupBorderIndex(tree());
    expect(GROUP_BORDER_MARGINS).toEqual({SECTOR:12,AREA:25,REGION:60});
    expect(covers(index.border('s1'),at(-10,0))).toBe(true);
    expect(covers(index.border('s1'),at(-20,0))).toBe(false);
    expect(covers(index.border('a1'),at(-30,0))).toBe(true);
    expect(covers(index.border('a1'),at(-45,0))).toBe(false);
  });
  it('ignores a stored outline or point of the group itself',()=>{
    const drawn:GeoJSON.Polygon={type:'Polygon',coordinates:[[[-10,37],[-8,37],[-8,39],[-10,39],[-10,37]]]};
    const places=tree().map(p=>p.placeId==='s1'?{...p,footprint:drawn,location:{coordinates:[-9.5,38.5] as XY}}:p);
    const index=groupBorderIndex(places);
    expect(index.border('s1')).toEqual(groupBorderIndex(tree()).border('s1'));
    const shown=withGroupExtents(places,index).find(p=>p.placeId==='s1')!;
    // The stored outline is gone; the sector opens and frames by the box of its rocks, padded by its margin.
    expect(shown.footprint).toBeNull();
    expect(shown.openingBounds![0][0]).toBeCloseTo(-9-east(12),6);
    expect(shown.openingBounds![1][0]).toBeCloseTo(-9+east(72),6);
    expect(shown.openingBounds![1][1]).toBeCloseTo(38+north(27),6);
    const kept=withGroupExtents(places.map(p=>p.placeId==='s1'?{...p,openingBounds:[[-9.2,37.9],[-9.1,38]] as [[number,number],[number,number]]}:p),index).find(p=>p.placeId==='s1')!;
    expect(kept.openingBounds![0]).toEqual([-9.2,37.9]);
    expect(kept.openingBounds![1][0]).toBeCloseTo(-9+east(72),6);
    expect(withGroupExtents(places,index).find(p=>p.placeId==='empty')!.openingBounds).toBeUndefined();
    expect(withGroupExtents(places,index).find(p=>p.placeId==='s1-b0')).toBe(places.find(p=>p.placeId==='s1-b0'));
  });
  it('gives the same border whatever order the places come in',()=>{
    const places=tree();
    expect(groupBorderIndex([...places].reverse()).border('r')).toEqual(groupBorderIndex(places).border('r'));
  });
  it('takes in every corner of a cliff recorded as a line, and a rock given only as a map place',()=>{
    const cliff={placeId:'c',parentPlaceId:'s',kind:'CLIFF',geometry:{type:'LineString' as const,coordinates:[at(0,0),at(150,0)]}};
    const index=groupBorderIndex([place('s','SECTOR',null),cliff,place('b','BOULDER','s',at(150,80)),{placeId:'n',parentPlaceId:'s',kind:'BOULDER',geometry:null}]);
    expect(covers(index.border('s'),at(75,0))).toBe(true);
    expect(covers(index.border('s'),at(150,40))).toBe(true);
    expect(index.placed('s')).toBe(2);
  });
  it('survives a loop in the tree',()=>{
    const index=groupBorderIndex([place('x','SECTOR','y'),place('y','AREA','x'),place('b','BOULDER','x',at(0,0))]);
    expect(index.border('x')).toBeDefined();
    expect(()=>index.border('y')).not.toThrow();
  });
});

describe('the wash',()=>{
  const border:GeoJSON.Polygon={type:'Polygon',coordinates:[[[-9,38],[-8.99,38],[-8.99,38.01],[-9,38]]]};
  it('is fainter at each wider level, a little stronger when chosen, and never a line',()=>{
    expect(groupBorderStyle('SECTOR',false).opacity).toBe(.25);
    expect(groupBorderStyle('AREA',false).opacity).toBe(.19);
    expect(groupBorderStyle('REGION',false).opacity).toBe(.14);
    expect(groupBorderStyle('SECTOR',true).opacity).toBe(.36);
    expect(groupBorderStyle('SECTOR',false,undefined,true).opacity).toBe(.138);
    expect(groupBorderStyle('AREA',false,{REGION:'#111111',AREA:'#222222',SECTOR:'#333333'}).color).toBe('#222222');
    const features=groupBorderFeatures([{placeId:'s',name:'S',kind:'SECTOR',border,active:true,interactive:false},{placeId:'r',name:'R',kind:'REGION',border,active:false,interactive:true}]);
    expect(features.map(f=>f.properties!.placeId)).toEqual(['r','s']);
    expect(features.every(f=>f.properties!.wash===true)).toBe(true);
    expect(features.map(f=>f.properties!.tint)).toEqual([.14,.36]);
    for(const key of ['width','lineOpacity','casing','edge'])expect(Object.keys(features[0]!.properties!)).not.toContain(key);
  });
  it('thins out across the border in steps that add up to the whole tint',()=>{
    const index=groupBorderIndex([place('s','SECTOR',null),place('b1','BOULDER','s',at(0,0)),place('b2','BOULDER','s',at(40,0))]);
    const wash=index.wash('s')!;
    expect(wash).toHaveLength(GROUP_BORDER_FADE.length);
    // Widest first: 12 m round the rocks is the border; the tint starts about 5 m outside it and is whole 5 m inside.
    const reach=(shape:GroupBorder)=>[17,14,11,8,5].find(metres=>covers(shape,at(20,metres)));
    expect(wash.map(reach)).toEqual([17,11,8,5]);
    expect(covers(index.border('s'),at(20,11))).toBe(true);expect(covers(index.border('s'),at(20,14))).toBe(false);
    const [shown]=shownGroupBorders([{place:{placeId:'s',name:'S',kind:'SECTOR'},active:true,interactive:true}],index);
    const features=groupBorderFeatures([shown!]);
    expect(features.map(f=>f.id)).toEqual(['s:0','s:1','s:2','s:3']);
    expect(features.every(f=>f.properties!.id==='s'&&f.properties!.tint===.36)).toBe(true);
    const share=features[0]!.properties!.opacity as number;
    expect(1-(1-share)**features.length).toBeCloseTo(.36,2);
    // A border given without its steps (a printed guide map) is one fill at the whole tint.
    expect(groupBorderFeatures([{placeId:'p',name:'P',kind:'SECTOR',border,active:false,interactive:false}]).map(f=>f.properties!.opacity)).toEqual([.25]);
  });
  it('is stronger only for a group somebody chose, not for every innermost group while browsing',()=>{
    const index=groupBorderIndex([place('s','SECTOR',null),place('b1','BOULDER','s',at(0,0))]);
    const open=[{place:{placeId:'s',name:'S',kind:'SECTOR'},active:true,interactive:true}];
    expect(shownGroupBorders(open,index,true)[0]!.active).toBe(true);
    expect(shownGroupBorders(open,index,false)[0]!.active).toBe(false);
  });
  const fakeMap=()=>{
    const layers:any[]=[],sources=new Map<string,any>();
    return {layers,sources,map:{getSource:(id:string)=>sources.get(id),addSource:(id:string,source:any)=>sources.set(id,{...source,setData(data:any){this.data=data;}}),
      getLayer:(id:string)=>layers.find(layer=>layer.id===id),addLayer:(layer:any)=>layers.push(layer)} as any};
  };
  it('draws fills only: no line, casing or dashes',()=>{
    const {map,layers,sources}=fakeMap();
    updateContainerFootprints(map,[],undefined,[{placeId:'s',name:'S',kind:'SECTOR',border,active:false,interactive:true}]);
    const wash=layers.filter(layer=>JSON.stringify(layer.filter)==='["==",["get","wash"],true]');
    expect(wash.map(layer=>[layer.id,layer.type])).toEqual([['rockdev-selected-footprint-wash','fill']]);
    expect(wash[0].paint['fill-antialias']).toBe(false);
    expect(JSON.stringify(wash)).not.toMatch(/line|dasharray|casing/);
    // Every other layer of the source is a drawn outline (a search area's) and leaves the wash alone.
    const drawn=layers.filter(layer=>!wash.includes(layer));
    expect(drawn.map(layer=>layer.id.replace('rockdev-selected-footprint',''))).toEqual(['-fill','-casing','-line','-sketch']);
    expect(drawn.every(layer=>JSON.stringify(layer.filter).includes('["!=",["get","wash"],true]'))).toBe(true);
    expect(layers.indexOf(wash[0])).toBeLessThan(layers.indexOf(drawn[0]));
    expect(sources.get('rockdev-selected-footprint').data.features.map((f:any)=>f.properties.wash)).toEqual([true]);
  });
  it('never draws a stored outline of a sector, an area or a region; a search area keeps its own',()=>{
    const stored={placeId:'x',parentPlaceId:null,name:'x',footprint:border,location:null,labelPoint:null};
    const data=containerFootprintGeoJson([{place:{...stored,kind:'SECTOR'},active:true,interactive:true},{place:{...stored,placeId:'a',kind:'AREA'},active:false,interactive:true},
      {place:{...stored,placeId:'r',kind:'REGION'},active:false,interactive:true},{place:{...stored,placeId:'q',kind:'SEARCH_AREA'},active:true,interactive:true}]);
    expect(data.features.map(f=>f.properties!.placeId)).toEqual(['q']);
    expect(data.features[0]!.properties).toMatchObject({width:3,opacity:.12});
    expect(data.features[0]!.properties!.wash).toBeUndefined();
  });
  it('shows the borders of the groups the map has open, from their members alone',()=>{
    const rock=(id:string,x:number)=>place(id,'BOULDER','s',at(x,0));
    const members=[place('a','AREA',null),place('s','SECTOR','a'),rock('b1',0),rock('b2',40),place('t','SECTOR','a')];
    const index=groupBorderIndex(members),places=withGroupExtents(members,index);
    const context=hierarchyContext(places,'s',new Set(places.map(p=>p.placeId)),18);
    const shown=shownGroupBorders(context.footprints,index,Boolean(context.expansion));
    // The sector without a placed rock is chosen by the opening rules and still has nothing to draw.
    expect(context.footprints.map(f=>f.place.placeId).sort()).toEqual(['a','s','t']);
    expect(shown.map(b=>[b.placeId,b.active])).toEqual([['a',false],['s',true]]);
    expect(covers(shown[1]!.border,at(20,0))).toBe(true);
  });
});

// Live 2027-01-01 (Sierra de Albarracín, Sesimbra): a click on a region moved the camera to where the region's border
// fits, while the markers still measured the region by the owner's box round its sectors' parkings. That smaller box
// opens a quarter step closer in, so the chosen region showed no areas; and a chosen group kept its own pin.
describe('choosing a group on the map',()=>{
  const SCREEN={width:819,height:752};
  const raw:HierarchyPlace[]=[
    // The owner's opening box of the region is the little box round one sector's parking.
    {...place('r','REGION',null),labelPoint:{coordinates:at(900,400)},openingBounds:[at(880,380),at(1100,520)]},
    place('a1','AREA','r'),place('a2','AREA','r'),place('s1','SECTOR','a1'),place('s2','SECTOR','a2'),
    place('b1','BOULDER','s1',at(0,0)),place('b2','BOULDER','s1',at(60,30)),place('b3','BOULDER','s2',at(2600,900)),place('b4','BOULDER','s2',at(2700,980)),
    // A region with a pin and nothing placed below it has no border.
    {...place('bare','REGION',null),labelPoint:{coordinates:at(9000,9000)}},place('bare-a','AREA','bare'),
  ];
  const index=groupBorderIndex(raw),places=withGroupExtents(raw,index);
  const view=(zoom:number)=>({west:-10,south:37,east:-8,north:39,containerScreen:SCREEN,zoom});
  const landing=(id:string,from:readonly HierarchyPlace[])=>{
    const node=placeSelection(from.find(p=>p.placeId===id)!)!.node;
    return containerZoomSteps(node.containerBounds!,SCREEN)!.open;
  };
  const pins=(from:readonly HierarchyPlace[],selected:string,zoom:number)=>
    buildMapNodesV1(from,zoom,view(zoom),mapHierarchyExpansion(from,selected),{selectedId:selected}).flatMap(n=>n.kind==='PLACE'?[n.placeId]:n.children.map(c=>c.placeId)).sort();
  it('opens the chosen region where its camera stops, and shows its areas in place of its pin',()=>{
    const zoom=landing('r',places);
    expect(pins(places,'r',zoom)).toEqual(['a1','a2','bare']);
    // One step further out it is shut again, so the camera lands exactly on the opening step.
    expect(pins(places,'r',zoom-.25)).toContain('r');
  });
  it('documents the fault: markers measured by the owner box stay shut at the border camera',()=>{
    const zoom=landing('r',places);
    expect(landing('r',raw)).toBeGreaterThan(zoom);
    expect(pins(raw,'r',zoom)).toEqual(['bare','r']);
  });
  it('opens an area and a sector the same way, down to the rocks',()=>{
    expect(pins(places,'a2',landing('a2',places))).toEqual(expect.arrayContaining(['s2']));
    expect(pins(places,'a2',landing('a2',places))).not.toContain('a2');
    const inside=pins(places,'s2',landing('s2',places));
    expect(inside).toEqual(expect.arrayContaining(['b3','b4']));expect(inside).not.toContain('s2');
  });
  // The camera is worked out once, on the screen of that moment. Right after a choice the screen changes (a side panel
  // opens or closes, a phone sheet is dragged down), and with a larger map the opening step of the same group lies
  // further in. The group somebody chose must not shut again, or never open, because of that.
  const smallMap={width:390,height:305},largeMap={width:1280,height:752};
  const shownOn=(selected:string,zoom:number,chosen?:{placeId:string;zoom:number})=>
    buildMapNodesV1(places,zoom,{west:-10,south:37,east:-8,north:39,containerScreen:largeMap,...(chosen?{chosen}:{})},mapHierarchyExpansion(places,selected),{selectedId:selected})
      .flatMap(n=>n.kind==='PLACE'?[n.placeId]:n.children.map(c=>c.placeId)).sort();
  const cameraOn=(id:string,screen:{width:number;height:number})=>containerZoomSteps(placeSelection(places.find(p=>p.placeId===id)!)!.node.containerBounds!,screen)!.open;
  it('holds a chosen group open from the zoom its camera went to, when the map grows afterwards',()=>{
    const zoom=cameraOn('r',smallMap);
    expect(cameraOn('r',largeMap)).toBeGreaterThan(zoom);
    // Measured on the larger map alone, the region would still be shut where the camera stopped.
    expect(shownOn('r',zoom)).toContain('r');
    expect(shownOn('r',zoom,{placeId:'r',zoom})).toEqual(['a1','a2','bare']);
    // Zooming out one step shuts it, as before.
    expect(shownOn('r',zoom-.25,{placeId:'r',zoom})).toContain('r');
    // The camera of another group says nothing about this one.
    expect(shownOn('r',zoom,{placeId:'bare',zoom})).toContain('r');
  });
  it('holds the groups above a chosen group open with it, and tints what opened',()=>{
    const zoom=cameraOn('a2',smallMap),chosen={placeId:'a2',zoom};
    expect(cameraOn('a2',largeMap)).toBeGreaterThan(zoom);
    const seen=shownOn('a2',zoom,chosen);
    expect(seen).toContain('s2');expect(seen).not.toContain('a2');expect(seen).not.toContain('r');
    const view={west:-10,south:37,east:-8,north:39,containerScreen:largeMap};
    const tinted=(extra:object)=>hierarchyContext(places,'a2',new Set(places.map(p=>p.placeId)),zoom,{...view,...extra}).footprints.map(f=>f.place.placeId);
    expect(tinted({chosen})).toContain('s2');
    expect(tinted({})).not.toContain('s2');
  });
  it('keeps the pin of a chosen group that has no border, beside what it holds',()=>{
    expect(places.find(p=>p.placeId==='bare')!.bordered).toBeUndefined();
    expect(places.find(p=>p.placeId==='r')!.bordered).toBe(true);
    expect(pins(places,'bare',12)).toContain('bare');
  });
});


describe('shapes worked out a little at a time',()=>{
  // A region of two areas, three sectors with rocks and one sector with none: five shapes to work out.
  const tree=():HierarchyPlace[]=>[place('R','REGION',null),place('A1','AREA','R'),place('A2','AREA','R'),
    place('S1','SECTOR','A1'),place('S2','SECTOR','A1'),place('S3','SECTOR','A2'),place('S0','SECTOR','A2'),
    place('k1','BOULDER','S1',at(10,10)),place('k2','BOULDER','S1',at(40,25)),place('k3','BOULDER','S2',at(300,80)),
    place('k4','BOULDER','S3',at(1500,700)),place('k5','BOULDER','S3',at(1540,720)),place('gym','CLIMBING_FACILITY','R',at(5,5))];
  const shown=(...ids:string[])=>ids.map(id=>({place:{placeId:id,name:id,kind:id[0]==='R'?'REGION':id[0]==='A'?'AREA':'SECTOR'},active:false,interactive:true}));
  // Turns run by hand, one at a time, as the page would run them when it has a moment.
  const turns=()=>{const queue:(()=>void)[]=[];return {queue,defer:(run:()=>void)=>{queue.push(run);return ()=>{const i=queue.indexOf(run);if(i>=0)queue.splice(i,1);};}};};

  it('answers at once only for a group that is worked out, or that has nothing to draw',()=>{
    const index=groupBorderIndex(tree());
    expect(['R','A1','A2','S1','S2','S3'].map(index.ready)).toEqual([false,false,false,false,false,false]);
    // Nothing placed below it, a rock, a gym, an unknown id: no shape to wait for.
    expect(['S0','k1','gym','nowhere'].map(index.ready)).toEqual([true,true,true,true]);
    expect(index.border('S1')).toBeDefined();
    expect(index.ready('S1')).toBe(true);
    expect(index.ready('A1')).toBe(false);
  });
  it('makes one shape a call, the groups a group holds before the group itself',()=>{
    const index=groupBorderIndex(tree()),order:string[]=[];
    for(let calls=1;calls<=9;calls++){
      const before=['S1','S2','S3','A1','A2','R'].filter(index.ready);
      const done=index.prepare('R');
      order.push(...['S1','S2','S3','A1','A2','R'].filter(id=>index.ready(id)&&!before.includes(id)));
      expect(order).toHaveLength(Math.min(calls,6));
      if(done)break;
    }
    expect(order.at(-1)).toBe('R');
    expect(order.indexOf('S1')).toBeLessThan(order.indexOf('A1'));
    expect(order.indexOf('S2')).toBeLessThan(order.indexOf('A1'));
    expect(order.indexOf('S3')).toBeLessThan(order.indexOf('A2'));
    expect(index.prepare('R')).toBe(true);
    // The same shapes as when they are asked for in one go.
    const whole=groupBorderIndex(tree());
    for(const id of ['R','A1','A2','S1','S2','S3']){expect(index.border(id)).toEqual(whole.border(id));expect(index.wash(id)).toEqual(whole.wash(id));}
  });
  it('draws only what is ready when asked to, and never works a shape out on the way',()=>{
    const index=groupBorderIndex(tree());
    expect(shownGroupBorders(shown('R','A1','S1'),index,true,true)).toEqual([]);
    expect(['R','A1','S1'].map(index.ready)).toEqual([false,false,false]);
    index.prepare('S1');
    expect(shownGroupBorders(shown('R','A1','S1'),index,true,true).map(border=>border.placeId)).toEqual(['S1']);
    // Without the flag it answers whole, as before.
    expect(shownGroupBorders(shown('R','A1','S1'),index).map(border=>border.placeId)).toEqual(['R','A1','S1']);
  });
  it('spreads a region over turns and says when the shapes are ready',()=>{
    const index=groupBorderIndex(tree()),{queue,defer}=turns();let said=0;
    prepareGroupBorders(index,['R','A1','R'],()=>said++,{budget:0,defer});
    // Nothing is worked out in the call itself: the page goes on first.
    expect(queue).toHaveLength(1);
    expect(index.ready('S1')).toBe(false);
    let ran=0;
    while(queue.length){queue.shift()!();ran++;expect(ran).toBeLessThan(20);}
    // One shape a turn with no budget: three sectors, two areas, the region.
    expect(ran).toBe(6);
    expect(['R','A1','A2','S1','S2','S3'].every(index.ready)).toBe(true);
    expect(said).toBeGreaterThanOrEqual(1);
    expect(shownGroupBorders(shown('R','A1'),index,true,true)).toHaveLength(2);
  });
  it('works through several shapes in one turn while the budget lasts',()=>{
    const index=groupBorderIndex(tree()),{queue,defer}=turns();let said=0;
    prepareGroupBorders(index,['R'],()=>said++,{budget:60_000,defer});
    queue.shift()!();
    expect(queue).toHaveLength(0);
    expect(index.ready('R')).toBe(true);
    expect(said).toBe(1);
  });
  it('does nothing when every shape is ready, and stops when told to',()=>{
    const index=groupBorderIndex(tree()),{queue,defer}=turns();let said=0;
    index.border('R');
    prepareGroupBorders(index,['R','S0','nowhere'],()=>said++,{defer});
    expect(queue).toHaveLength(0);
    const other=groupBorderIndex(tree());
    const stop=prepareGroupBorders(other,['R'],()=>said++,{budget:0,defer});
    queue.shift()!();
    expect(queue).toHaveLength(1);
    stop();
    expect(queue).toHaveLength(0);
    expect(other.ready('R')).toBe(false);
    expect(said).toBe(0);
  });
});
