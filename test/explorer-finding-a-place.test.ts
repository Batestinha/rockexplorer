import {describe,expect,it} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex,ClimbingExplorerPageSchema,ClimbingExplorerQuerySchema} from '../src/climbing/explorer.js';
import {explorerPage} from '../src/climbing/explorer-districts.js';
import {explorerSearch,sortChildren} from '../src/climbing/explorer-browse.js';
function record(id:string,kind:ClimbingRecord['kind'],name:string,parentId:string|null=null,extra:Partial<ClimbingRecord>={}):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},sources:[],characteristics:[],media:[],
    establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
}
const font=(value:string)=>({grade:{system:'Font',value}} as Partial<ClimbingRecord>);
const stars=(n:number)=>({characteristics:[{key:'QUALITY',valueSchemaVersion:1,value:{stars:n}}]} as unknown as Partial<ClimbingRecord>);
const made={generated:true} as Partial<ClimbingRecord>;
const records=[record('roca','REGION','Cabo da Roca'),record('forte','AREA','Forte do Espinhaço','roca'),
  record('espinhaco','SECTOR','Espinhaço','forte'),record('baia','SECTOR','Baía','forte',{description:'A norte do Espinhaço.'}),
  record('lagos','PROBLEM','3000 lagos','espinhaco',{...font('6B'),description:'No Espinhaço.'}),
  record('p10','PROBLEM','Bloco 10','espinhaco',{...font('6A'),...stars(1)}),record('p2','PROBLEM','Bloco 2','espinhaco',{...font('7A'),...stars(3)}),
  record('mar','PROBLEM','Mar','baia',font('6B')),
  // Nobody has placed Arca de Noé: its three containers were made by machine.
  record('r1','REGION','Arca de Noé · sector · area · region',null,made),record('a1','AREA','Arca de Noé · sector · area','r1',made),
  record('s1','SECTOR','Arca de Noé · sector','a1',made),record('arca','PROBLEM','Arca de Noé','s1',font('6B')),
  // Half placed: a machine-made sector in a real area.
  record('s2','SECTOR','Solto · sector','forte',made),record('solto','PROBLEM','Solto','s2',font('6C')),
  record('search','SEARCH_AREA','Alto da Pena')];
const index=new ClimbingExplorerIndex(records.map(r=>({record:r,updatedAt:'2026-12-24T00:00:00.000Z'})),new Map(),'1');
const ids=(q:object)=>ClimbingExplorerPageSchema.parse(index.page(q)).items.map(i=>i.id);
describe('finding a place',()=>{
  it('ignores accents and case, and puts the place itself first',()=>{
    expect(ids({q:'espinhaço'})).toEqual(['espinhaco','forte','baia','lagos']);
    for(const q of ['espinhaco','ESPINHACO',' espinhaço '])expect(ids({q})).toEqual(ids({q:'espinhaço'}));
    expect(ids({q:'baia'})).toEqual(['baia']);
  });
  it('matches words in any order but never returns climbs through a parent alone',()=>{
    expect(ids({q:'roca bloco'})).toEqual(['p2','p10']);expect(ids({q:'2 espinhaco'})).toContain('p2');
    expect(ids({q:'espinhaco'})).not.toContain('p2');expect(ids({q:'bloco inexistente'})).toEqual([]);
    expect(explorerSearch('  ')).toBeNull();
  });
  it('keeps direct places discoverable in flat browse when an edit removes the parent name',()=>{
    const area=record('area','AREA','Vale do Céu','roca');
    const sector=record('wall','SECTOR','Parede','area',{generated:true,description:'Vale do Céu'});
    const peers=[records[0]!,area,record('east','SECTOR','Leste','area'),
      record('lower','SECTOR','Baixo','area'),record('far','SECTOR','Longe','forte'),records[1]!,
      record('fake','SECTOR','Solto · sector','area',made),record('rock','BOULDER','Granito','wall'),
      record('problem','PROBLEM','Eco','wall'),record('parking','PARKING','Parque','area')];
    for(const version of [sector,{...sector,revision:2,description:''}]){
      const current=new ClimbingExplorerIndex([...peers,version].map(record=>({record,updatedAt:'2026-12-24T00:00:00.000Z'})),
        new Map([['legacy','wall']]),String(version.revision));
      const query={q:'  VALE  DO CEU ',mode:'FLAT',browse:true};
      const results=(options:object={})=>current.page({...query,...options}).items.map(i=>i.id);
      expect(results()).toEqual(['area','lower','east','wall']);
      expect(results({kind:'SECTOR',offset:2,limit:1})).toEqual(['wall']);
      expect(results({within:'forte'})).toEqual([]);
      expect(results({q:'Parede'})).toEqual(['wall']);
      expect(results({q:'',mode:'TREE',parent:'area',kind:'SECTOR'})).toEqual(['lower','east','wall']);
      expect(current.item('legacy')).toBe(current.item('wall'));
      expect(current.item('wall')).toMatchObject({revision:version.revision,description:version.description,parentId:'area'});
      if(version.revision===2){
        expect(results({browse:false})).toEqual(['area']);
        expect(results({mode:'TREE',parent:'area'})).toEqual([]);
        expect(results({q:'vale'})).toEqual(['area']);
        expect(results({q:'Cabo da Roca'})).toEqual(['roca','forte','area']);
      }
    }
  });
  it('keeps every record without the browse option, and leaves out machine-made places with it',()=>{
    expect(ids({mode:'TREE'})).toContain('r1');
    expect(ids({mode:'TREE',browse:'true'})).toEqual(['roca','search']);
    expect(ids({mode:'TREE',browse:true,parent:'forte'})).toEqual(['baia','espinhaco','solto']);
    expect(ids({q:'arca',browse:true})).toEqual(['arca']);expect(index.item('r1')?.name).toContain('region');
    expect(ids({placeUnknown:true,browse:true})).toEqual(['arca']);
  });
  it('counts matching climbs by sector, and says how many have no known place',()=>{
    const page=ClimbingExplorerPageSchema.parse(index.page({discipline:'BOULDERING',minimumGrade:'6A',maximumGrade:'6C',group:'SECTOR',browse:true}));
    expect(page.items.map(i=>[i.id,i.details.matches])).toEqual([['espinhaco',2],['baia',1],['forte',1]]);
    expect([page.total,page.matches,page.unplaced]).toEqual([3,5,1]);
    expect(page.items[0]!.view).toBeUndefined();expect(page.items[0]!.details.childFacts).toBeUndefined();
    const second=index.page({discipline:'BOULDERING',group:'SECTOR',offset:1,limit:1});expect(second.items.map(i=>i.id)).toEqual(['baia']);
  });
  it('applies a district before counting',async()=>{
    const page=await explorerPage(index,{within:'country:PT',discipline:'BOULDERING',group:'SECTOR'});
    expect([page.items,page.total]).toEqual([[],0]);expect(page).toMatchObject({matches:0,unplaced:0});
  });
  it('sorts by quality, unrated last, and gives a page the facts to order its climbs',()=>{
    expect(ids({kind:'PROBLEM',within:'espinhaco',sort:'QUALITY'})).toEqual(['p2','p10','lagos']);
    const item=index.item('espinhaco')!,facts=item.details.childFacts as Parameters<typeof sortChildren>[1],children=item.view!.children;
    const order=(sort:Parameters<typeof sortChildren>[2])=>sortChildren(children,facts,sort).map(c=>c.id);
    expect(order('NAME')).toEqual(['lagos','p2','p10']);expect(order('GRADE')).toEqual(['p10','lagos','p2']);expect(order('QUALITY')).toEqual(['p2','p10','lagos']);
    expect(sortChildren(children,{p10:{order:1},lagos:{order:2}},'ORDER').map(c=>c.id)).toEqual(['p10','lagos','p2']);
  });
  it('sends strict older readers nothing new unless asked',()=>{
    const page=index.page({q:'mar'});expect(Object.keys(page).sort()).toEqual(['contract','items','limit','offset','revision','schemaVersion','total','unlocated']);
    for(const key of ['browse','group','placeUnknown'])expect(Object.keys(ClimbingExplorerQuerySchema.parse({}))).not.toContain(key);
  });
});
