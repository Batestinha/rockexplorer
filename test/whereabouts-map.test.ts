import {describe,expect,it} from 'vitest';
import {placeArtwork,placeArtworkKeys,placeArtworkPresentation,WHEREABOUTS_LABEL} from '../src/map/place-artwork.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';
import {containerFootprintGeoJson,hierarchyContext} from '../src/map/container-footprints.js';
import {placeMarkerKey} from '../src/map/presentation-registry.js';

const circle={type:'Polygon' as const,coordinates:[[[-8.02,39],[-8,39.02],[-7.98,39],[-8,38.98],[-8.02,39]]]};
const sector={placeId:'s',parentPlaceId:'a',kind:'SECTOR' as const,name:'Fissurões',lifecycle:'DEVELOPMENT_ADVANCED',location:null,labelPoint:null,footprint:null};
const whereabouts={placeId:'w',parentPlaceId:'s',kind:'SEARCH_AREA' as const,name:'Fissurões · whereabouts from the guide',lifecycle:'DEVELOPMENT_STARTED',
  location:{type:'Point' as const,coordinates:[-8,39] as [number,number]},labelPoint:{type:'Point' as const,coordinates:[-8,39] as [number,number]},footprint:circle,sketch:true};
const prospect={...whereabouts,placeId:'p',name:'Prospect',sketch:false,prospect:{origin:'SCANNER'}};
describe('a guide\'s whereabouts on the shared map',()=>{
  it('has its own artwork, grey like the sketch tier, and a legend label',()=>{
    expect(placeArtwork(whereabouts)).toBe('GUIDE_WHEREABOUTS');expect(placeMarkerKey(whereabouts)).toBe('GUIDE_WHEREABOUTS');
    expect(placeArtwork(prospect)).not.toBe('GUIDE_WHEREABOUTS');expect(placeArtwork({kind:'SEARCH_AREA'})).toBe('BOULDER_SEARCH_AREA');
    expect(placeArtworkKeys).toContain('GUIDE_WHEREABOUTS');expect(placeArtworkPresentation.GUIDE_WHEREABOUTS.label).toBe(WHEREABOUTS_LABEL);
  });
  it('is marked and ringed without being selected, while other search areas stay the applications\' business',()=>{
    const places=[sector,whereabouts,prospect];
    // Above the sector's expansion zoom the whereabouts stand as their own marker; below it the sector's marker sits on them.
    const features=hierarchyFeatures(places as never,undefined,18,()=>({priority:1,color:'#000',iconId:'x'})).features.map(f=>f.properties);
    expect(features.some(p=>p!.id==='w'&&p!.sketch===true&&p!.kind==='SEARCH_AREA')).toBe(true);
    expect(features.some(p=>p!.id==='p')).toBe(false);
    const context=hierarchyContext(places as never,undefined,new Set(['s','w','p']),15,{west:-9,south:38,east:-7,north:40});
    expect(context.footprints.map(f=>f.place.placeId)).toContain('w');expect(context.footprints.map(f=>f.place.placeId)).not.toContain('p');
    const drawn=containerFootprintGeoJson(context.footprints as never).features.find(f=>f.id==='w')!;
    expect(drawn.properties).toMatchObject({sketch:true,color:'#64748b'});
  });
});
