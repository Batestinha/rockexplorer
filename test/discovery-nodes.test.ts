import {describe,expect,it} from 'vitest';
import {locateAdministrativeAreas,type AdministrativeAssignment} from '../src/map/administrative-areas.js';
import {buildMapNodesV1,type HierarchyPlace} from '../src/map/hierarchy.js';
import {DISCOVERY_SLOT_PIXELS,administrativeOpening,discoveryNodes,type DiscoveryItem} from '../src/map/marker-collapse.js';

type Point=[number,number];
const POINTS={sintra:[-9.39,38.79],cabo:[-9.5005,38.7804],arrabida:[-8.98,38.48],penha:[-8.27,41.43],estrela:[-7.61,40.32],piedade:[-8.668,37.081]} as const satisfies Record<string,Point>;
async function areas(points:Record<string,Point>):Promise<Map<string,AdministrativeAssignment>>{return locateAdministrativeAreas(new Map(Object.entries(points)));}
const item=(key:string,family:DiscoveryItem['family'],point:Point,administrative?:AdministrativeAssignment,weight=1):DiscoveryItem=>({key,family,point,weight,administrative});

describe('search areas and opportunities group like every other marker, each family on its own (user, 2026-11-13)',()=>{
  it('collapses each family into its own country and region markers, beside the place group',async()=>{
    const found=await areas(POINTS);
    const items=[item('search:sintra','SEARCH_AREA',POINTS.sintra,found.get('sintra')),item('search:penha','SEARCH_AREA',POINTS.penha,found.get('penha')),
      item('candidate:cabo','CANDIDATE',POINTS.cabo,found.get('cabo')),item('candidate:estrela','CANDIDATE',POINTS.estrela,found.get('estrela'),40)];
    const far=discoveryNodes(items,4);
    expect(far.map(node=>[node.key,node.count,node.offset])).toEqual([
      ['area:country:PT|CANDIDATE',41,[DISCOVERY_SLOT_PIXELS,0]],['area:country:PT|SEARCH_AREA',2,[-DISCOVERY_SLOT_PIXELS,0]]]);
    // Both sit on Portugal's label point, the place group's, and open when it does.
    const country=found.get('sintra')!.country;
    for(const node of far){expect(node.point).toEqual(country.label);expect(node.area?.id).toBe('country:PT');expect(node.nextExpansionZoom).toBeGreaterThan(4);}
    const regions=discoveryNodes(items,6);
    expect(regions.map(node=>node.key)).toEqual([
      'area:region:nuts:PT11|SEARCH_AREA','area:region:nuts:PT19|CANDIDATE','area:region:nuts:PT1A|CANDIDATE','area:region:nuts:PT1A|SEARCH_AREA']);
    // Each region opens by its own fit: large Norte and Centro before small Grande Lisboa, as for places.
    expect(discoveryNodes(items,7.2).map(node=>node.key)).toEqual(['area:region:nuts:PT1A|CANDIDATE','area:region:nuts:PT1A|SEARCH_AREA','group:CANDIDATE:candidate:estrela','search:penha']);
    // Estrela's 40 are one server aggregate, so it stays a group; the rest stand alone once Grande Lisboa opens.
    expect(discoveryNodes(items,9).map(node=>[node.key,node.kind])).toEqual([['candidate:cabo','SINGLE'],['group:CANDIDATE:candidate:estrela','GROUP'],
      ['search:penha','SINGLE'],['search:sintra','SINGLE']]);
    // Whole-area totals from a server summary win over the items in view.
    expect(discoveryNodes(items,4,{areaTotals:new Map([['country:PT|CANDIDATE',39171]])}).find(node=>node.family==='CANDIDATE')?.count).toBe(39171);
  });
  it('opens areas at the same zoom for places, search areas and opportunities',async()=>{
    const found=await areas(POINTS);
    // Places only in Lisbon and Setúbal; an opportunity in the Algarve. Alone, the places would open Portugal earlier.
    const places:HierarchyPlace[]=[{placeId:'sintra',parentPlaceId:null,name:'Sintra',kind:'REGION',labelPoint:{coordinates:POINTS.sintra},administrative:found.get('sintra')},
      {placeId:'arrabida',parentPlaceId:null,name:'Arrábida',kind:'REGION',labelPoint:{coordinates:POINTS.arrabida},administrative:found.get('arrabida')}];
    const items=[item('candidate:piedade','CANDIDATE',POINTS.piedade,found.get('piedade'))];
    const shared=[...places.map(p=>p.administrative),...items.map(i=>i.administrative)];
    const opening=administrativeOpening(shared,0),portugal=found.get('sintra')!.country;
    const opens=opening.opensAt(portugal);
    for(const zoom of [opens-0.05,opens+0.05]){
      const placeNodes=buildMapNodesV1(places,zoom,undefined,undefined,{otherAssignments:items.map(i=>i.administrative)});
      const discovery=discoveryNodes(items,zoom,{otherAssignments:places.map(p=>p.administrative)});
      const placesCollapsed=placeNodes.some(node=>node.key==='area:country:PT'),discoveryCollapsed=discovery.some(node=>node.area?.id==='country:PT');
      expect(placesCollapsed).toBe(zoom<opens);expect(discoveryCollapsed).toBe(placesCollapsed);
    }
  });
  it('keeps the families apart closer in, groups overlapping markers by their drawn size and splits them where they part',()=>{
    const near:Point=[-9.39,38.79],beside:Point=[-9.3899,38.7901],far:Point=[-9.2,38.9];
    const items=[item('search:a','SEARCH_AREA',near),item('search:b','SEARCH_AREA',beside),item('candidate:a','CANDIDATE',near),
      item('candidate:b','CANDIDATE',beside),item('candidate:far','CANDIDATE',far)];
    const nodes=discoveryNodes(items,12);
    const groups=nodes.filter(node=>node.kind==='GROUP');
    expect(groups.map(node=>[node.family,node.itemKeys])).toEqual([['CANDIDATE',['candidate:a','candidate:b']],['SEARCH_AREA',['search:a','search:b']]]);
    expect(nodes.find(node=>node.key==='candidate:far')).toMatchObject({kind:'SINGLE',count:1,offset:[0,0]});
    for(const group of groups){
      expect(group.nextExpansionZoom).toBeGreaterThan(12);
      expect(discoveryNodes(items,group.nextExpansionZoom!).some(node=>node.kind==='GROUP'&&node.family===group.family)).toBe(false);
    }
  });
  it('treats a server aggregate as a group that always opens one zoom closer',()=>{
    const cell=item('cell:1','CANDIDATE',[-9.39,38.79],undefined,250);
    expect(discoveryNodes([cell],9.4)).toEqual([expect.objectContaining({kind:'GROUP',count:250,nextExpansionZoom:10})]);
    expect(discoveryNodes([item('candidate:x','CANDIDATE',[-9.39,38.79])],9.4)[0]?.kind).toBe('SINGLE');
  });
});
