import {describe,it,expect} from 'vitest';
import {presentApproachSections} from '../src/climbing/access-presentation.js';
import {guideWalk} from '../src/climbing/guide-walk.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import type {ApproachCoordinate,ApproachSection} from '../src/climbing/approach-network.js';

const xy=(x:number):ApproachCoordinate=>[x/10000,40];
const marker='rockingest:trail:v1:'+'a'.repeat(64);
function trail(sourceId=marker):ApproachSection{
  const shared={edition:'1',permission:'ALLOWED',recordedAt:'2026-12-25T00:00:00Z'} as const;
  return {mode:'FREE',coordinates:[xy(1),xy(2),xy(3)],path:{
    schemaVersion:1,segmentId:'00000000-0000-4000-8000-000000000001',revision:1,classification:'ESTIMATED_CONNECTOR',
    sources:[{...shared,kind:'GUIDEBOOK',sourceId},{...shared,kind:'IMAGERY',sourceId:'aerial'}],
    evidence:{method:'PERMITTED_IMAGERY',notes:'',photoIds:[]},attributes:{},derivedFrom:[]}};
}
const pieces=(section:ApproachSection)=>[[{mode:'FREE' as const,coordinates:[xy(0),xy(1)]}],[section]];
describe('reviewed trail reconstruction',()=>{
  it('distinguishes an estimate, preserves trims and keeps adjacent estimates separate',()=>{
    const s=trail(),extra=trail('ordinary');
    extra.coordinates=[xy(3),xy(4)];
    const p=presentApproachSections([...pieces(s),[extra]])!;
    expect(p.reconstructedRanges).toEqual([[1,3]]);
    expect(p.connectorRanges).toEqual([[1,3],[3,4]]);
    expect(guideWalk(p).legs.map(l=>l.instruction)).toEqual(['FOLLOW','ESTIMATED','ESTIMATED']);
    const features=accessLineFeatures({id:'a',name:'test',...p});
    expect(features.map(f=>f.properties?.label)).toEqual(['test','Reconstructed','']);
    expect(features[1]?.properties).toMatchObject({connector:true,reconstructed:true});
    const trimmed=accessLineFeatures({id:'a',name:'test',...p,arrival:xy(1.5)});
    expect(trimmed.at(-1)?.properties?.label).toBe('Reconstructed');
    expect((trimmed.at(-1)?.geometry as GeoJSON.LineString).coordinates).toHaveLength(2);
  });
  it('does not relabel old, manual, failed or malformed evidence',()=>{
    for(const id of ['user',marker.slice(0,-1)]){
      expect(presentApproachSections(pieces(trail(id)))?.reconstructedRanges).toBeUndefined();
    }
    for(const kind of ['NO_ROUTE','ROUTED'] as const){
      const p=presentApproachSections(pieces(trail()),null,[undefined,kind])!;
      expect(p.reconstructedRanges).toBeUndefined();
      expect(p.unverifiedRanges).toEqual([[1,3]]);
    }
  });
});
