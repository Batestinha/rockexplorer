import {describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {ATTRIBUTION,COUNTRIES,GRID,REGION_LOADERS} from '@topomare/administrative-areas';
import {ADMINISTRATIVE_ATTRIBUTION,administrativeOpenZoom,locateAdministrativeAreas,resolveAdministrativeAreas,type AdministrativeAssignment} from '../src/map/administrative-areas.js';
import {directory} from '../src/map/administrative-directory.js';
import {buildMapNodesV1,isCountGroup,mapHierarchyExpansion,type HierarchyPlace} from '../src/map/hierarchy.js';
import {hierarchyFeatures} from '../src/map/hierarchy-features.js';

type Place=HierarchyPlace&{lifecycle:string};
const place=(id:string,kind:HierarchyPlace['kind'],lng:number,lat:number,parent:string|null=null):Place=>
  ({placeId:id,parentPlaceId:parent,name:id,kind,labelPoint:{coordinates:[lng,lat]},location:{coordinates:[lng,lat]},lifecycle:'DEVELOPMENT_ADVANCED'});
const appearance=()=>({priority:1,color:'#2f6b3a',iconId:'place'});
async function located(places:Place[],language='en'):Promise<Place[]>{
  const found=await locateAdministrativeAreas(new Map(places.map(p=>[p.placeId,p.location!.coordinates])),language);
  return places.map(p=>{const administrative=found.get(p.placeId);return administrative?{...p,administrative}:p;});
}

// Climbing places across Portugal and abroad, at their real positions.
const PLACES={
  sintra:[-9.39,38.79],caboDaRoca:[-9.5005,38.7804],arrabida:[-8.98,38.48],penha:[-8.27,41.43],estrela:[-7.61,40.32],
  piedade:[-8.668,37.081],madeira:[-16.9,32.65],siurana:[0.93,41.26],fontainebleau:[2.6,48.4],yosemite:[-119.6,37.73],
  kalymnos:[26.98,36.98],openSea:[-14,38.5],
} as const satisfies Record<string,[number,number]>;

describe('administrative areas (plans/marker-collapse-pipeline.md, step 5)',()=>{
  it('resolves saved identities on a cold start without fetching regional polygons',async()=>{
    const loaders=['ES','PT'].map(id=>vi.spyOn(REGION_LOADERS,id).mockRejectedValue(new Error('offline')));
    try{
      const found=await resolveAdministrativeAreas(new Map([
        ['a',{country:'country:ES',region:'region:nuts:ES24'}],
        ['b',{country:'country:PT',region:'region:nuts:PT11'}],
        ['c',{country:'country:PT',region:null}],
        ['d',{country:'country:ES',region:'region:nuts:PT11'}],
        ['e',{country:null,region:null}]
      ]),'pt');
      expect(found.get('a')).toMatchObject({country:{name:'Espanha'},region:{id:'region:nuts:ES24'}});
      expect(found.get('b')).toMatchObject({country:{name:'Portugal'},region:{name:'Norte'}});
      expect(found.get('c')?.region).toBeNull();
      expect(found.get('d')).toMatchObject({country:{id:'country:ES'},region:null});
      expect(found.has('e')).toBe(false);
      for(const loader of loaders)expect(loader).not.toHaveBeenCalled();
    }finally{for(const loader of loaders)loader.mockRestore();}
  });
  it('keeps the public directory in sync with all pinned names, labels and navigation bounds',()=>{
    const entries=[];
    for(const country of Object.keys(REGION_LOADERS).sort()){
      // Avoid compiling every optional chunk in the test runner.
      const file=new URL('../packages/administrative-areas/regions/'+country+'.js',import.meta.url);
      const records=JSON.parse(readFileSync(file,'utf8').split('export default ')[1]!.trim().slice(0,-1));
      for(const {id,name,names,label,bounds} of records){
        entries.push({country,id,name,names,label,bounds});
      }
    }
    expect(directory).toEqual(entries);
  });
  it('ships the licence attribution and a region module for every country the grid names',()=>{
    expect(ATTRIBUTION).toContain('© EuroGeographics');expect(ADMINISTRATIVE_ATTRIBUTION).toContain('© EuroGeographics');
    const named=new Set(Object.values(GRID).flat());
    for(const country of COUNTRIES)if(country.hasRegions)expect(REGION_LOADERS[country.id],country.id).toBeTypeOf('function');
    expect(named.has('PT')).toBe(true);
  });
  it('puts places in their country and statistical region: NUTS 2 in Europe, the first division elsewhere',async()=>{
    const found=await locateAdministrativeAreas(new Map(Object.entries(PLACES)),'pt');
    const at=(id:keyof typeof PLACES)=>{const a=found.get(id) as AdministrativeAssignment|undefined;return a?`${a.country.id} ${a.region?.id??'-'} ${a.region?.name??''}`:'none';};
    expect(at('sintra')).toBe('country:PT region:nuts:PT1A Grande Lisboa');
    // A sea cliff on the coastline still belongs to its region.
    expect(at('caboDaRoca')).toBe('country:PT region:nuts:PT1A Grande Lisboa');
    expect(at('arrabida')).toBe('country:PT region:nuts:PT1B Península de Setúbal');
    expect(at('penha')).toBe('country:PT region:nuts:PT11 Norte');
    // "Centro (PT)" in the source: the country disambiguation is not part of the name.
    expect(at('estrela')).toBe('country:PT region:nuts:PT19 Centro');
    expect(at('piedade')).toBe('country:PT region:nuts:PT15 Algarve');
    expect(at('madeira')).toMatch(/^country:PT region:nuts:PT30 /u);
    expect(at('siurana')).toMatch(/^country:ES region:nuts:ES51 /u);
    expect(at('fontainebleau')).toMatch(/^country:FR region:nuts:FR10 /u);
    expect(at('yosemite')).toMatch(/^country:US region:ne1:\S+ Calif/u);
    expect(at('kalymnos')).toMatch(/^country:GR region:nuts:EL42 /u);
    expect(at('openSea')).toBe('none');
    expect(found.get('siurana')?.country.name).toBe('Espanha');
  });
  it('opens an area by fit: a country by its main landmass, a small region later than a large one',()=>{
    const portugal=COUNTRIES.find(c=>c.id==='PT')!;
    expect(administrativeOpenZoom(portugal.mainBounds)).toBeGreaterThan(4.5);
    expect(administrativeOpenZoom(portugal.mainBounds)).toBeLessThan(5.5);
    // The islands would make Portugal open almost at once.
    expect(administrativeOpenZoom(portugal.bounds)).toBeLessThan(3.5);
    expect(administrativeOpenZoom([-9.5,38.6,-8.8,39.1])).toBeGreaterThan(7.5);
  });
  it('collapses everything into the country far out, into regions further in, and leaves the places once a region opens',async()=>{
    const places=await located([place('sintra','REGION',...PLACES.sintra),place('cabo','AREA',...PLACES.caboDaRoca),
      place('arrabida','REGION',...PLACES.arrabida),place('penha','REGION',...PLACES.penha),place('estrela','REGION',...PLACES.estrela),
      place('lisbon-gym','CLIMBING_FACILITY',-9.15,38.74),place('search','SEARCH_AREA',-8.0,39.5)]);
    const far=buildMapNodesV1(places,4);
    const country=far.find(node=>node.key==='area:country:PT')!;
    expect(country).toMatchObject({kind:'COUNT_GROUP',area:{level:0,name:'Portugal'},immediateMemberCount:4});
    expect(isCountGroup(country)).toBe(true);
    // Search areas are still drawn by the applications themselves (step 2), so they stay out of area groups.
    expect(far.some(node=>node.kind==='PLACE'&&node.placeId==='search')).toBe(true);
    const regional=buildMapNodesV1(places,country.nextExpansionZoom!);
    const keys=regional.filter(node=>node.key.startsWith('area:')).map(node=>node.key).sort();
    expect(keys).toEqual(['area:area:region:nuts:PT1A','area:gym:region:nuts:PT1A','area:region:nuts:PT11','area:region:nuts:PT19','area:region:nuts:PT1A','area:region:nuts:PT1B']);
    const lisbon=regional.find(node=>node.key==='area:region:nuts:PT1A')!;
    expect(lisbon.children.map(child=>child.placeId).sort()).toEqual(['sintra']);
    expect(regional.find(node=>node.key==='area:gym:region:nuts:PT1A')?.children)
      .toMatchObject([{placeId:'lisbon-gym',family:'GYM'}]);
    // A region with one place is still its region at this distance.
    expect(regional.find(node=>node.key==='area:region:nuts:PT11')).toMatchObject({immediateMemberCount:1,area:{name:'Norte'}});
    const open=buildMapNodesV1(places,lisbon.nextExpansionZoom!);
    expect(open.some(node=>node.key==='area:region:nuts:PT1A')).toBe(false);
    expect(open.some(node=>node.kind==='PLACE'&&node.placeId==='sintra')).toBe(true);
    const feature=hierarchyFeatures(places,undefined,country.nextExpansionZoom!,appearance).features.find(f=>f.properties?.nodeKey==='area:region:nuts:PT1A')!;
    expect(feature.properties).toMatchObject({kind:'GROUP',name:'Grande Lisboa',count:1});
    expect(buildMapNodesV1([...places].reverse(),4)).toEqual(far);
  });
  it('keeps the areas of a selected place open, and leaves places without areas as they were',async()=>{
    const places=await located([place('sintra','REGION',...PLACES.sintra),place('penha','REGION',...PLACES.penha)]);
    const selected=buildMapNodesV1(places,4,undefined,mapHierarchyExpansion(places,'sintra'));
    expect(selected.some(node=>node.key==='area:country:PT')).toBe(false);
    expect(selected.some(node=>node.key==='area:region:nuts:PT11')).toBe(true);
    const plain=[place('sintra','REGION',...PLACES.sintra)];
    expect(buildMapNodesV1(plain,4)).toEqual([expect.objectContaining({kind:'PLACE',placeId:'sintra'})]);
  });
});
