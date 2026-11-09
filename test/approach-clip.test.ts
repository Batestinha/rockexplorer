import {describe,it,expect} from 'vitest';
import {approachSectorArrival,clipLineAtArrival,lineMetres,meetSectorEdge,pointReachesSector,withoutSpurs,type SectorPolygon} from '../src/map/approach-clip.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';

// Sector: lon -8.999..-8.99, lat 38..38.01. The approach comes from the west along lat 38.005.
const sector:SectorPolygon={type:'Polygon',coordinates:[[[-8.999,38],[-8.99,38],[-8.99,38.01],[-8.999,38.01],[-8.999,38]]]};
const path:[number,number][]=[[-9.002,38.005],[-9.0005,38.005],[-8.998,38.005],[-8.995,38.006]];

describe('approach arrival at the sector border',()=>{
  it('finds the first border crossing, not the authored end inside the sector',()=>{
    const arrival=approachSectorArrival(sector,path)!;
    expect(arrival.edge).toBe(1);
    expect(arrival.coordinate[0]).toBeCloseTo(-8.999,9);expect(arrival.coordinate[1]).toBeCloseTo(38.005,9);
    expect(pointReachesSector(sector,arrival.coordinate)).toBe(true);
  });
  it('follows the border when the sector grows or shrinks',()=>{
    const grown:SectorPolygon={type:'Polygon',coordinates:[[[-9.001,38],[-8.99,38],[-8.99,38.01],[-9.001,38.01],[-9.001,38]]]};
    expect(approachSectorArrival(grown,path)!.coordinate[0]).toBeCloseTo(-9.001,9);
    const shrunk:SectorPolygon={type:'Polygon',coordinates:[[[-8.9985,38],[-8.99,38],[-8.99,38.01],[-8.9985,38.01],[-8.9985,38]]]};
    expect(approachSectorArrival(shrunk,path)!.coordinate[0]).toBeCloseTo(-8.9985,9);
  });
  it('has no arrival when the path starts inside or never reaches the sector',()=>{
    expect(approachSectorArrival(sector,[[-8.995,38.005],[-8.996,38.006]])).toBeUndefined();
    expect(approachSectorArrival(sector,[[-9.01,38.005],[-9.005,38.005]])).toBeUndefined();
  });
  it('treats an inner ring as outside the sector',()=>{
    const holed:SectorPolygon={type:'Polygon',coordinates:[sector.coordinates[0]!,[[-8.996,38.004],[-8.994,38.004],[-8.994,38.006],[-8.996,38.006],[-8.996,38.004]]]};
    expect(pointReachesSector(holed,[-8.995,38.005])).toBe(false);
    expect(approachSectorArrival(holed,[[-8.995,38.005],[-8.995,38.0075]])!.coordinate[1]).toBeCloseTo(38.006,9);
  });
});

describe('clipping a drawn line at its arrival',()=>{
  it('keeps the authored prefix and ends exactly at the arrival',()=>{
    const arrival=approachSectorArrival(sector,path)!.coordinate,clipped=clipLineAtArrival(path,arrival);
    expect(clipped.reached).toBe(true);expect(clipped.coordinates).toEqual([path[0],path[1],arrival]);
    expect(lineMetres(clipped.coordinates)).toBeLessThan(lineMetres(path));
  });
  it('leaves lines that do not pass through the arrival untouched',()=>{
    const clipped=clipLineAtArrival([[-9.1,38.1],[-9.09,38.1]],[-8.999,38.005]);
    expect(clipped.reached).toBe(false);expect(clipped.coordinates).toEqual([[-9.1,38.1],[-9.09,38.1]]);
  });
  it('draws map lines and their parking connectors only up to the arrival',()=>{
    const arrival=approachSectorArrival(sector,path)!.coordinate;
    const features=accessLineFeatures({id:'route',name:'Approach',coordinates:path,connectorRanges:[[0,1]],arrival});
    expect(features.map(f=>f.properties?.connector)).toEqual([true,false]);
    expect((features.at(-1)!.geometry as GeoJSON.LineString).coordinates.at(-1)).toEqual(arrival);
    const whole=accessLineFeatures({id:'route',name:'Approach',coordinates:path,connectorRanges:[[0,1]]});
    expect((whole.at(-1)!.geometry as GeoJSON.LineString).coordinates.at(-1)).toEqual(path.at(-1));
  });
});

describe('approach ends shown as walked',()=>{
  const m=(metres:number)=>metres/111_320;
  it('drops a short hook where snapping turned back on itself, and keeps a real switchback',()=>{
    // East 100 m, a 6 m hook back west, then on east: the hook goes.
    const hooked:[number,number][]=[[-9,38],[-9+m(100),38],[-9+m(94),38+m(1)],[-9+m(200),38]];
    const cleaned=withoutSpurs(hooked);expect(cleaned).toHaveLength(3);
    for(let i=1;i<cleaned.length;i++)expect(cleaned[i]![0]).toBeGreaterThan(cleaned[i-1]![0]);
    // A switchback with 40 m legs stays.
    const switchback:[number,number][]=[[-9,38],[-9+m(40),38+m(5)],[-9,38+m(10)],[-9+m(40),38+m(15)]];
    expect(withoutSpurs(switchback)).toHaveLength(4);
  });
  it('meets the sector edge when the path stops short, from where it comes nearest',()=>{
    // Stops 0.001 deg (about 88 m) west of the sector after wandering back.
    const short:[number,number][]=[[-9.002,38.005],[-9.0005,38.005],[-9.0008,38.0052]];
    const met=meetSectorEdge(sector,short)!;
    expect(met.at(-1)).toEqual([-8.999,38.005]);expect(met).toHaveLength(3);
    expect(meetSectorEdge(sector,[[-9.1,38.005],[-9.05,38.005]])).toBeUndefined();
  });
});
