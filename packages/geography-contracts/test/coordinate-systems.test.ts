import {describe,expect,it} from 'vitest';
import {CoordinateSystemSchema,coordinateSystemIdentity,projectOnDatum,projector,resolveCoordinateSystem} from '../src/coordinate-systems.js';
import {ProcessingGridSchema,cellAt,cellBounds,cellKey,cellOf,cellRing,cellWindow,cellsCovering,ownsPoint,parseCellKey} from '../src/processing-grid.js';

const dms=(d:number,m:number,s=0)=>Math.sign(d||1)*(Math.abs(d)+m/60+s/3600);
const system=(id:string)=>{const found=resolveCoordinateSystem(id);if(!found)throw Error('unknown '+id);return found;};

describe('coordinate systems',()=>{
  it('reproduces the published Transverse Mercator example (EPSG guidance note 7-2, British National Grid)',()=>{
    const [easting,northing]=projectOnDatum(system('EPSG:27700'),[dms(0,30),dms(50,30)]);
    expect(easting).toBeCloseTo(577274.99,1);expect(northing).toBeCloseTo(69740.50,1);
  });
  it('reproduces the published Lambert Conformal Conic example (EPSG guidance note 7-2, NAD27 Texas South Central)',()=>{
    const texas=CoordinateSystemSchema.parse({id:'REGION:texas-south-central',name:'NAD27 / Texas South Central',method:'LAMBERT_CONFORMAL_CONIC_2SP',
      ellipsoid:'CLARKE_1866',datum:{name:'NAD27',toWgs84:'EQUIVALENT'},latitudeOfOrigin:dms(27,50),centralMeridian:-99,
      standardParallel1:dms(28,23),standardParallel2:dms(30,17),falseEasting:2000000,falseNorthing:0,unit:'us-survey-foot'});
    const metres=projectOnDatum(texas,[-96,dms(28,30)]),feet=projector(texas).toNative(metres);
    expect(feet[0]).toBeCloseTo(2963503.91,1);expect(feet[1]).toBeCloseTo(254759.80,1);
  });
  it('puts the UTM central meridian at 500 km and the meridian arc at its known length',()=>{
    const [easting,northing]=projector(system('EPSG:32630')).forward([-3,40]);
    expect(easting).toBeCloseTo(500000,4);expect(northing).toBeCloseTo(4427757.219,2);
    // The southern zones count north from ten million metres at the equator.
    expect(projector(system('EPSG:32760')).forward([177,0])[1]).toBeCloseTo(10000000,4);
    expect(projector(system('EPSG:32760')).forward([177,-40])[1]).toBeCloseTo(10000000-4427757.219,2);
  });
  it('round-trips every method to well under a millimetre, in both hemispheres and in feet',()=>{
    for(const [id,lon,lat] of [['EPSG:3763',-7.4,41.2],['EPSG:3763',-9.3,37.1],['EPSG:25830',-3.6,39.4],['EPSG:2193',170.1,-44.6],
      ['EPSG:3112',146.3,-42.1],['EPSG:2154',5.7,45.2],['EPSG:2229',-118.6,34.4],['EPSG:3857',12,-33],['EPSG:4326',-70,-33]] as const){
      const p=projector(system(id)),[x,y]=p.forward([lon,lat]),[backLon,backLat]=p.inverse([x,y]);
      expect(Math.abs(backLon-lon)*111e3,id).toBeLessThan(1e-4);expect(Math.abs(backLat-lat)*111e3,id).toBeLessThan(1e-4);
      const native=p.toNative([x,y]),again=p.fromNative(native);
      expect(again[0]).toBeCloseTo(x,6);expect(again[1]).toBeCloseTo(y,6);
    }
  });
  it('has Portugal TM06 centred on its origin with true scale',()=>{
    const p=projector(system('EPSG:3763'));
    const origin=p.forward([-8.133108333333334,39.668258333333333]);
    expect(origin[0]).toBeCloseTo(0,6);expect(origin[1]).toBeCloseTo(0,6);
    // One arc-minute of latitude on the central meridian is its ellipsoidal length (about 1850.3 m at 39.7° N).
    expect(p.forward([-8.133108333333334,39.668258333333333+1/60])[1]).toBeCloseTo(1850.3,0);
  });
  it('keeps feet out of the metric plane and applies them only to native coordinates',()=>{
    const p=projector(system('EPSG:2229')),metres=p.forward([-118,33.5]);
    expect(metres[0]).toBeCloseTo(2000000.0001,2);expect(metres[1]).toBeCloseTo(500000.0001,2);
    expect(p.toNative(metres)[0]).toBeCloseTo(6561666.667,2);
  });
  it('shifts a datum that differs from WGS 84 and comes back',()=>{
    const osgb=projector(system('EPSG:27700')),same=projectOnDatum(system('EPSG:27700'),[-1.5,52.5]),shifted=osgb.forward([-1.5,52.5]);
    const offset=Math.hypot(shifted[0]-same[0],shifted[1]-same[1]);
    expect(offset).toBeGreaterThan(60);expect(offset).toBeLessThan(160);
    const [lon,lat]=osgb.inverse(shifted);
    expect(Math.abs(lon+1.5)*111e3).toBeLessThan(0.02);expect(Math.abs(lat-52.5)*111e3).toBeLessThan(0.02);
  });
  it('leaves an unknown system unknown, lets a region define one, and reads identities from dataset text',()=>{
    expect(resolveCoordinateSystem('EPSG:999999')).toBeUndefined();
    expect(resolveCoordinateSystem('EPSG:32661')).toBeUndefined();
    expect(resolveCoordinateSystem('EPSG:25829')?.name).toBe('ETRS89 / UTM zone 29N');
    const custom=CoordinateSystemSchema.parse({id:'REGION:island-grid',name:'Island grid',method:'TRANSVERSE_MERCATOR',ellipsoid:'WGS84',
      datum:{name:'WGS 84',toWgs84:'EQUIVALENT'},latitudeOfOrigin:-20,centralMeridian:57.5,scaleFactor:1,falseEasting:1000000,falseNorthing:1000000});
    expect(resolveCoordinateSystem('REGION:island-grid')).toBeUndefined();
    expect(resolveCoordinateSystem('REGION:island-grid',[custom])).toBe(custom);
    const centre=projector(custom).forward([57.5,-20]);
    expect(centre[0]).toBeCloseTo(1000000,6);expect(centre[1]).toBeCloseTo(1000000,6);
    expect(coordinateSystemIdentity('EPSG:3763')).toBe('EPSG:3763');
    expect(coordinateSystemIdentity('urn:ogc:def:crs:EPSG::25830')).toBe('EPSG:25830');
    expect(coordinateSystemIdentity('urn:ogc:def:crs:OGC:1.3:CRS84')).toBe('EPSG:4326');
    expect(coordinateSystemIdentity('PROJCS["ETRS89 / Portugal TM06",GEOGCS["ETRS89",DATUM["x",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6258"]],AUTHORITY["EPSG","4258"]],PROJECTION["Transverse_Mercator"],AUTHORITY["EPSG","3763"]]')).toBe('EPSG:3763');
    expect(coordinateSystemIdentity('PROJCRS["NZGD2000 / NZTM2000",BASEGEOGCRS["NZGD2000",ID["EPSG",4167]],ID["EPSG",2193]]')).toBe('EPSG:2193');
    // A compound system is identified by its horizontal part, never by its heights.
    expect(coordinateSystemIdentity('COMPD_CS["TM06 + height",PROJCS["ETRS89 / Portugal TM06",GEOGCS["ETRS89",AUTHORITY["EPSG","4258"]],AUTHORITY["EPSG","3763"]],VERT_CS["Cascais height",VERT_DATUM["Cascais",2005],UNIT["metre",1],AUTHORITY["EPSG","5780"]],AUTHORITY["EPSG","9999"]]')).toBe('EPSG:3763');
    expect(coordinateSystemIdentity('COMPD_CS["only heights",VERT_CS["h",UNIT["metre",1],AUTHORITY["EPSG","5780"]]]')).toBeUndefined();
    // A projection without an authority cannot be guessed.
    expect(coordinateSystemIdentity('PROJCS["Custom",GEOGCS["GCS",DATUM["D",SPHEROID["S",6378137,298.25]]],PROJECTION["Transverse_Mercator"]]')).toBeUndefined();
    expect(coordinateSystemIdentity('')).toBeUndefined();
  });
});

describe('processing grids',()=>{
  const grid=ProcessingGridSchema.parse({crs:'EPSG:3763',cellSizeMetres:512,overlapMetres:32});
  const tm06=projector(system('EPSG:3763'));
  it('gives every point exactly one owning cell, with lower and left edges inclusive',()=>{
    expect(cellOf(grid,[0,0])).toEqual({x:0,y:0});
    expect(cellOf(grid,[511.999,511.999])).toEqual({x:0,y:0});
    expect(cellOf(grid,[512,0])).toEqual({x:1,y:0});
    expect(cellOf(grid,[-0.001,-0.001])).toEqual({x:-1,y:-1});
    expect(cellBounds(grid,{x:-1,y:2})).toEqual([-512,1024,0,1536]);
    expect(cellWindow(grid,{x:0,y:0})).toEqual([-32,-32,544,544]);
    expect(parseCellKey(cellKey({x:-12,y:7}))).toEqual({x:-12,y:7});
    expect(()=>parseCellKey('1,2')).toThrow();
  });
  it('reports a detection in an overlap margin from its owner only',()=>{
    // An object 5 m past the shared edge is seen by both jobs and belongs to the eastern cell.
    const object:[number,number]=[517,100];
    const seenBy=[{x:0,y:0},{x:1,y:0}].filter(cell=>{const [a,b,c,d]=cellWindow(grid,cell);return object[0]>=a&&object[0]<c&&object[1]>=b&&object[1]<d;});
    expect(seenBy).toHaveLength(2);
    expect(seenBy.filter(cell=>ownsPoint(grid,cell,object))).toEqual([{x:1,y:0}]);
  });
  it('finds the same cell for the same ground and draws it where it is',()=>{
    const cell=cellAt(grid,tm06,[-8.0,39.7]);
    const ring=cellRing(grid,tm06,cell);
    expect(ring).toHaveLength(17);expect(ring[0]).toEqual(ring.at(-1));
    for(const corner of ring)expect(Math.hypot((corner[0]+8.0)*85e3,(corner[1]-39.7)*111e3)).toBeLessThan(800);
    const [minX,minY]=cellBounds(grid,cell),back=tm06.forward(ring[0]!);
    expect(back[0]).toBeCloseTo(minX,3);expect(back[1]).toBeCloseTo(minY,3);
  });
  it('covers an area with every cell it touches, honours holes and says when it stops early',()=>{
    const coarse=ProcessingGridSchema.parse({crs:'EPSG:3763',cellSizeMetres:1000});
    // A square of exactly 3 km by 2 km in grid metres, expressed in longitude and latitude.
    const corner=(x:number,y:number)=>tm06.inverse([x,y]);
    const square=[[[corner(100,100),corner(2900,100),corner(2900,1900),corner(100,1900),corner(100,100)]]];
    const covering=cellsCovering(coarse,tm06,square);
    expect(covering.truncated).toBe(false);
    expect(covering.cells.map(cellKey)).toEqual(['0_0','1_0','2_0','0_1','1_1','2_1']);
    // A hole that swallows the middle cell of the lower row removes it; cells the hole only cuts stay.
    const hole=[corner(900,-100),corner(2100,-100),corner(2100,1100),corner(900,1100),corner(900,-100)];
    const ringed=[[[corner(-900,-900),corner(3900,-900),corner(3900,1900),corner(-900,1900),corner(-900,-900)],hole]];
    const keys=cellsCovering(coarse,tm06,ringed).cells.map(cellKey);
    expect(keys).not.toContain('1_0');expect(keys).toContain('0_0');expect(keys).toContain('2_0');expect(keys).toContain('1_1');
    expect(cellsCovering(coarse,tm06,square,4)).toMatchObject({truncated:true,cells:{length:4}});
    // Cells deep inside a large polygon, far from any edge, are found. Its sides are straight in longitude and
    // latitude, so they bow by some 160 m in grid metres; half a cell of clearance keeps the count exact.
    const wide=[[[corner(-49500,-49500),corner(49500,-49500),corner(49500,49500),corner(-49500,49500),corner(-49500,-49500)]]];
    const all=cellsCovering(coarse,tm06,wide,20000).cells;
    expect(all).toHaveLength(10000);expect(all[0]).toEqual({x:-50,y:-50});expect(all.at(-1)).toEqual({x:49,y:49});
  });
  it('refuses an overlap that would let two jobs own the same ground',()=>{
    expect(ProcessingGridSchema.safeParse({crs:'EPSG:3763',cellSizeMetres:64,overlapMetres:32}).success).toBe(false);
    expect(ProcessingGridSchema.safeParse({crs:'mainland',cellSizeMetres:512}).success).toBe(false);
  });
});
