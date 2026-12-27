import {describe,expect,it} from 'vitest';
import {vectorMarker,vectorTarget} from '../src/map/vector-markers.js';
import {detailedImageId,discoveryGroupImageId} from '../src/map/group-artwork.js';
import {discoveryMarkerImageId} from '../src/map/discovery-marker.js';
import {markers} from '../src/map/presentation-registry.js';
import {mixSteps} from '../src/map/discipline-mix.js';
import {countFrame} from '../src/map/marker-badges.js';

describe('vector map symbols and native placement boxes',()=>{
  it('keeps the original distribution including a one-route share through the level of detail change',()=>{
    const mix={BOULDERING:11,SPORT:0,TRAD:1,UNKNOWN:70};
    const early=detailedImageId('SECTOR','DEVELOPMENT_ADVANCED',10,false,mix);
    const close=detailedImageId('SECTOR','DEVELOPMENT_ADVANCED',16,false,mix);
    expect(vectorMarker(early)?.stage).toBeUndefined();
    expect(vectorMarker(close)).toMatchObject({face:'SECTOR',stage:'DEVELOPMENT_ADVANCED',steps:mixSteps(mix)});
    expect(vectorTarget(early)).toEqual([40,40]);
    expect(vectorTarget(close)).toEqual([64,64]);
  });
  it('preserves the face and the correct margin for each individual and grouped lead',()=>{
    for(const face of markers.leads){
      const id=discoveryMarkerImageId(face,'BUSTED');
      expect(vectorMarker(id)).toMatchObject({face,busted:true});
      expect(vectorTarget(id)).toEqual(face==='LEAD'?[40,40]:[64,64]);
      const group=discoveryGroupImageId('OPPORTUNITY',175,false,face);
      expect(vectorMarker(group)).toMatchObject({face,count:'175'});
      expect(vectorTarget(group)).toEqual(countFrame('175'));
    }
  });
  it('keeps gym groups, mixed rock groups and search areas distinct and leaves unrelated icons alone',()=>{
    expect(vectorMarker('rockexplorer-group:gym:21:0:b12s12t0u0')).toMatchObject({face:'CLIMBING_FACILITY',count:'21'});
    expect(vectorMarker('rockexplorer-group:ROCKS:3:0:none')).toMatchObject({face:'ROCKS',count:'3'});
    expect(vectorMarker(discoveryGroupImageId('SEARCH_AREA',80))).toEqual({face:'SEARCH_GROUP',count:'80'});
    expect(vectorTarget('outdoor-trail')).toBeUndefined();
  });
});
