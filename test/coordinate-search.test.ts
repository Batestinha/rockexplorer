import {describe,expect,it} from 'vitest';
import {coordinateGeographicEntry,isCoordinateEntry,parseCoordinateQuery} from '../src/map/coordinate-search.js';

const lisbon={latitude:38.7223,longitude:-9.1393};
describe('coordinate search',()=>{
  it.each([
    '38.7223, -9.1393','38.7223 -9.1393','38,7223 -9,1393','38.7223;-9.1393','(38.7223, -9.1393)',
    'N38.7223 W9.1393','38.7223N 9.1393W','38.7223 N 9.1393 O','9.1393W 38.7223N',`38°43.338'N 9°8.358'W`,
    'geo:38.7223,-9.1393?z=15','@38.7223,-9.1393','-9.1393 38.7223' /* only latitude-first is ambiguous */,
  ])('reads %s',query=>{
    const point=parseCoordinateQuery(query)!;
    if(query==='-9.1393 38.7223'){expect(point).toEqual({latitude:-9.1393,longitude:38.7223});return;}
    expect(point.latitude).toBeCloseTo(lisbon.latitude,4);expect(point.longitude).toBeCloseTo(lisbon.longitude,4);
  });
  it('reads Google Maps degrees, minutes and seconds',()=>{
    const point=parseCoordinateQuery(`38°43'20.3"N 9°08'21.5"W`)!;
    expect(point.latitude).toBeCloseTo(38.722306,5);expect(point.longitude).toBeCloseTo(-9.139306,5);
    expect(parseCoordinateQuery(`38° 43′ 20″ S, 9° 8′ E`)!.latitude).toBeCloseTo(-38.722222,5);
    expect(parseCoordinateQuery(`38°43'20S 9°8'W`)!.latitude).toBeLessThan(0);
  });
  it('treats an impossible latitude as a longitude-first pair',()=>{
    expect(parseCoordinateQuery('-120.5, 38.25')).toEqual({latitude:38.25,longitude:-120.5});
  });
  it.each(['Sintra','Sector 5','5 6','100, 200','91.0 181.0','38.7N -9.1W','38.7E 9.1E',`38.5°30' 9 W`,'','6a+ 7b'])('ignores %j',query=>{
    expect(parseCoordinateQuery(query)).toBeNull();
  });
  it('produces a selectable geographic entry at the typed point',()=>{
    const entry=coordinateGeographicEntry(lisbon);
    expect(entry).toMatchObject({name:'38.722300, -9.139300',category:'COORDINATES',bounds:null,
      location:{type:'Point',coordinates:[-9.1393,38.7223]}});
    expect(isCoordinateEntry(entry)).toBe(true);
    expect(isCoordinateEntry({featureId:'osm:1',category:'TOWN'})).toBe(false);
  });
});
