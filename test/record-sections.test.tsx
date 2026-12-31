import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ReactNode} from 'react';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {defaultRecordSection,normalizeRecordSection,recordSections} from '../src/climbing/record-sections.js';
import {normalizePlaceSection} from '../src/PlacePresentation.js';
import {RecordDetails,RecordNavigation} from '../src/RecordDetails.js';
import {ExplorerProvider,useExplorerLanguage} from '../src/ExplorerProvider.js';
import {setRecordViewChildDetails} from '../src/climbing/explorer.js';
import {emptyRopedClimb} from '../src/climbing/roped-model.js';
import {recordPanelBackLabel} from '../src/panel-navigation.js';

// The user's table (2026-11-20): each entity shows its own sections, the first shown is where the panel opens.
function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,revision:1,kind,parentId,name:id,description:'',visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',
    generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:kind==='APPROACH'?'sector':null,parkingId:null,segmentIds:[],
    line:kind==='PATH_SEGMENT'?{type:'LineString',coordinates:[[0,0],[1,0]]}:null});
}
const at=(x:number):{type:'Point';coordinates:[number,number]}=>({type:'Point',coordinates:[x,38]});
function fixture(){
  const region=record('region','REGION'),area=record('area','AREA','region'),sector=record('sector','SECTOR','area'),
    empty=record('empty','AREA','region'),
    boulder={...record('boulder','BOULDER','sector'),spatial:{point:at(-9),footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:5,evidenceIds:['e']}},
    onTopo={...record('on-topo','PROBLEM','boulder'),description:'Start on the low rail.'},loose=record('loose','PROBLEM','boulder'),
    bare=record('bare','BOULDER','sector'),cliff=record('cliff','CLIFF','sector'),
    route={...record('diedrito','ROUTE','cliff'),information:{schemaVersion:1 as const,history:[
      {id:'h1',kind:'OPENED' as const,text:'24/04/1999',dateText:'24/04/1999'},{id:'h2',kind:'OPENED' as const,text:'24/04/1999',dateText:'24/04/1999'},
      {id:'h3',kind:'OPENED' as const,text:'Yolanda Safont, Paulo Roxo'}]}},
    parking={...record('parking','PARKING'),sectorIds:['sector'],description:'Park clear of the gate.',spatial:{point:at(-9.1),footprint:null,precision:'APPROXIMATE' as const,horizontalUncertaintyMetres:20,evidenceIds:['p']}},
    segment={...record('segment','PATH_SEGMENT'),line:{type:'LineString' as const,coordinates:[[0,0],[1,0]] as [number,number][]}},
    approach={...record('approach','APPROACH','area'),sectorId:'sector',parkingId:'parking',segmentIds:['segment'],description:'Follow the wall.'};
  onTopo.grade={system:'FONT',value:'6A'};
  // A climb's own view carries the topos it is drawn on (published ones) and its own photos.
  onTopo.media=[{id:'photo',kind:'PHOTO',assetId:'photo',status:'READY',revision:1,sha256:'b'.repeat(64),problemIds:['on-topo']}];
  boulder.media=[{id:'drawing',kind:'TOPO',assetId:'drawing',status:'READY',revision:1,sha256:'c'.repeat(64),problemIds:['on-topo'],
    presentation:{schemaVersion:1,photoId:'00000000-0000-4000-8000-000000000001',documentId:'00000000-0000-4000-8000-000000000002',
      revisionId:'00000000-0000-4000-8000-000000000003',sha256:'a'.repeat(64),routes:[{problemId:'on-topo',number:1,color:'#ffffff',labelDrawn:true,name:null,grade:null}]}}];
  const records=[region,area,empty,sector,boulder,onTopo,loose,bare,cliff,route,parking,segment,approach];
  const index=new ClimbingExplorerIndex(records.map(r=>({record:r,updatedAt:'2026-11-20T00:00:00.000Z'})),new Map(),'1');
  return (id:string)=>index.item(id)!.view!;
}
const view=fixture();
const keys=(id:string)=>recordSections(view(id)).map(s=>s.key),labels=(id:string)=>recordSections(view(id)).map(s=>s.label);
const pt=(node:ReactNode)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT">{node}</ExplorerProvider>);

describe('record panel sections per entity (2.7.0)',()=>{
  it('a climb on a topo opens on its Topo; one without a topo opens on Details',()=>{
    expect(labels('on-topo')).toEqual(['Topo','Details']);expect(defaultRecordSection(view('on-topo'))).toBe('climbing');
    expect(keys('loose')[0]).toBe('details');expect(keys('loose')).not.toContain('climbing');
  });
  it('a rock opens on its topos; a rock with climbs but no topo lists them as Problems or Routes',()=>{
    expect(labels('boulder')).toEqual(['Topos','Details']);
    expect(labels('cliff')).toEqual(['Routes']);
    expect(keys('bare')).toEqual(['details']);
  });
  it('a sector opens on Parking and Approach, then its rocks; an area on its sectors; a region on its areas',()=>{
    expect(labels('sector')).toEqual(['Parking and Approach','Boulders and cliffs']);
    expect(labels('area')).toEqual(['Sectors']);expect(labels('region')).toEqual(['Areas']);
  });
  it('an empty place still has Details, which says nothing is recorded',()=>{
    expect(keys('empty')).toEqual(['details']);
    expect(pt(<RecordDetails view={view('empty')} imageUrl={()=>undefined}/>)).toContain('Não registado');
  });
  it('a parking and an approach open on Details; nothing has a History or Overview section',()=>{
    expect(keys('parking')[0]).toBe('details');expect(keys('approach')[0]).toBe('details');
    for(const id of ['on-topo','loose','boulder','cliff','diedrito','sector','area','region','parking','approach'])
      expect(keys(id).some(k=>(k as string)==='history'||(k as string)==='overview')).toBe(false);
  });
  it('an application section keeps that section shown',()=>{
    expect(recordSections(view('bare'),{filled:['climbing']})).toEqual([{key:'climbing',label:'Topos'}]);
  });
  it('old links open the record\'s first section; media is the topo section',()=>{
    expect(normalizeRecordSection('overview',view('sector'))).toBe('access');
    expect(normalizeRecordSection('history',view('on-topo'))).toBe('climbing');
    expect(normalizeRecordSection('media',view('boulder'))).toBe('climbing');
    expect(normalizeRecordSection('access',view('boulder'))).toBe('climbing');
    expect(normalizePlaceSection('overview')).toBeUndefined();expect(normalizePlaceSection('media')).toBe('climbing');
  });
});

describe('record panel rendering',()=>{
  it('the section bar shows only the record\'s sections, translated, with no History',()=>{
    const html=pt(<RecordNavigation view={view('sector')} onSection={()=>undefined} onSelect={()=>undefined}/>);
    expect(html).toContain('Estacionamento e Aproximação');expect(html).toContain('Blocos e falésias');
    expect(html).not.toContain('Histórico');expect(html).not.toContain('Vista geral');
    expect(html).toMatch(/data-section="access"[^>]*aria-current="page"|aria-current="page"[^>]*data-section="access"/u);
  });
  it('a route\'s opening history is one line in its Details, each statement once',()=>{
    const html=pt(<RecordDetails view={view('diedrito')} section="details" imageUrl={()=>undefined}/>);
    expect(html).toContain('Aberta por Yolanda Safont, Paulo Roxo em 24/04/1999');
    expect(html.match(/24\/04\/1999/gu)).toHaveLength(1);
  });
  it('shows original guide classifications separately in a route’s Details',()=>{
    const route={...record('guide-route','ROUTE'),description:'Follow the crack.',
      roped:emptyRopedClimb(),information:{schemaVersion:1 as const,classifications:[
        {id:'style',kind:'STYLE' as const,text:'Adventure',sourceId:'guide',evidenceIds:['style-reading']},
        {id:'type',kind:'TYPE' as const,text:'Multipitch',sourceId:'guide',evidenceIds:['type-reading']},
      ]}};
    const index=new ClimbingExplorerIndex([{record:ClimbingRecordSchema.parse(route),updatedAt:'2026-11-20T00:00:00.000Z'}],new Map(),'1');
    const html=pt(<RecordDetails view={index.item(route.id)!.view!} section="details" imageUrl={()=>undefined}/>);
    for(const text of ['Classificações do guia','Estilo','Adventure','Tipo','Multipitch','Follow the crack.'])expect(html).toContain(text);
  });
  it('shows exact table and caption grades with their source in Details',()=>{
    const table='V+V+, 6c+?/A0,  6a?',caption='V+, 6c+?/A0, 6a?';
    const route={...record('grade-route','ROUTE'),roped:emptyRopedClimb(),
      sources:[{sourceId:'guide',subjectId:'route',title:'Publisher Guide',url:'https://guide.test/route'}],
      information:{schemaVersion:1 as const,gradeReadings:[
        {id:'table',kind:'TABLE' as const,text:table,sourceId:'guide',evidenceIds:['table-proof']},
        {id:'diagram',kind:'SCHEMATIC' as const,text:'V / A1',sourceId:'guide',evidenceIds:['diagram-proof']},
        {id:'caption',kind:'PHOTO_CAPTION' as const,text:caption,sourceId:'guide',evidenceIds:['caption-proof']},
      ]}};
    const index=new ClimbingExplorerIndex([{record:ClimbingRecordSchema.parse(route),updatedAt:'2026-11-20T00:00:00.000Z'}],new Map(),'1');
    const html=pt(<RecordDetails view={index.item(route.id)!.view!} section="details" imageUrl={()=>undefined}/>);
    for(const text of ['Graduações no guia','Tabela do guia','Esquema','V / A1','Legenda da fotografia',table,caption,'https://guide.test/route','Publisher Guide'])
      expect(html).toContain(text);
  });
  it('a climb\'s Topo shows its description beside the topo, and Details does not repeat it',()=>{
    expect(pt(<RecordDetails view={view('on-topo')} imageUrl={()=>undefined}/>)).toContain('Start on the low rail.');
    expect(pt(<RecordDetails view={view('on-topo')} section="details" imageUrl={()=>undefined}/>)).not.toContain('Start on the low rail.');
  });
  it('a sector\'s rocks are listed in its places section, and a rock lists climbs not on a topo yet',()=>{
    expect(pt(<RecordDetails view={view('sector')} section="places" imageUrl={()=>undefined}/>)).toContain('>boulder<');
    const rock=pt(<RecordDetails view={view('boulder')} imageUrl={()=>undefined}/>);
    expect(rock).toContain('Ainda sem croqui');expect(rock).toContain('>loose<');
  });
  it('a place header counts its climbs',()=>{
    expect(pt(<RecordNavigation view={view('boulder')} onSection={()=>undefined} onSelect={()=>undefined}/>)).toContain('2 problemas');
  });
});

describe('Back on a record panel, the same in both applications',()=>{
  it('only somewhere to go back to gets a Back button',()=>{
    expect(recordPanelBackLabel(undefined)).toBeUndefined();
    expect(recordPanelBackLabel({kind:'record',name:'Mastodonte'})).toEqual({key:'Back to {name}',values:{name:'Mastodonte'}});
    expect(recordPanelBackLabel({kind:'record'})).toEqual({key:'Previous object'});
    expect(recordPanelBackLabel({kind:'results'})).toEqual({key:'Back to results'});
    expect(recordPanelBackLabel({kind:'list'})).toEqual({key:'Back to list'});
  });
});

describe('the shared panel reads the same in both applications',()=>{
  it('in Portuguese the core wording wins over an application\'s own; the application fills what the core lacks',()=>{
    const appWords:Record<string,string>={Sources:'Origens','Only in the app':'Só na aplicação'};
    const html=renderToStaticMarkup(<ExplorerProvider t={k=>appWords[k]??k} locale="pt-PT">
      <RecordNavigation view={view('diedrito')} onSection={()=>undefined} onSelect={()=>undefined} actions={<Probe/>}/></ExplorerProvider>);
    expect(html).toContain('Só na aplicação');expect(html).not.toContain('Origens');
  });
});
function Probe(){const {t}=useExplorerLanguage();return <span>{t('Only in the app')} {t('Sources')}</span>;}

describe('every climb row shows what a climber needs (user, 2026-11-20)',()=>{
  it('a cliff\'s topo row shows the route\'s grade, description, tags and roped facts, the bolts\' condition included',()=>{
    const cliff={...record('wall','CLIFF'),media:[{id:'wall-photo',kind:'PHOTO' as const,assetId:'wall-photo',status:'READY' as const,revision:1,sha256:'d'.repeat(64),problemIds:['crack']}]};
    const route={...record('crack','ROUTE','wall'),description:'Follow the crack to the ledge.',grade:{system:'FRENCH',value:'6a+'},
      characteristics:[{key:'HIGHBALL',valueSchemaVersion:1,value:{heightMetres:6}}],
      roped:{...emptyRopedClimb(),protectionStyle:'TRAD' as const,lengthMetres:25,ropeLengthMetres:60,gearNotes:'Cams 0.5–2'},
      information:{schemaVersion:1 as const,equipment:[{id:'e',text:'Old bolts at the top',component:'BOLTS' as const,condition:'CORRODED' as const}]}};
    try{
      setRecordViewChildDetails(true);
      const index=new ClimbingExplorerIndex([cliff,ClimbingRecordSchema.parse(route)].map(r=>({record:r,updatedAt:'2026-11-20T00:00:00.000Z'})),new Map(),'2');
      const html=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><RecordDetails view={index.item('wall')!.view!} imageUrl={()=>undefined}/></ExplorerProvider>);
      for(const text of ['6a+','Follow the crack to the ledge.','Traditional','25 m','Rope length 60 m','Gear: Cams 0.5–2','Bolts: Corroded'])expect(html).toContain(text);
      expect(html).toContain('Highball');
    }finally{setRecordViewChildDetails(false);}
  });
  it('without the owner\'s child details, a row still shows the roped facts the view always carried',()=>{
    const cliff={...record('wall2','CLIFF'),media:[{id:'p2',kind:'PHOTO' as const,assetId:'p2',status:'READY' as const,revision:1,sha256:'e'.repeat(64),problemIds:['crack2']}]};
    const route={...record('crack2','ROUTE','wall2'),roped:{...emptyRopedClimb(),protectionStyle:'SPORT' as const,boltCount:10,quickdrawCount:12}};
    const index=new ClimbingExplorerIndex([cliff,ClimbingRecordSchema.parse(route)].map(r=>({record:r,updatedAt:'2026-11-20T00:00:00.000Z'})),new Map(),'3');
    const html=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><RecordDetails view={index.item('wall2')!.view!} imageUrl={()=>undefined}/></ExplorerProvider>);
    for(const text of ['Sport','Bolts 10','Quickdraws 12'])expect(html).toContain(text);
  });
});


it('preserves a topo description once when only names are available for the parent scope',()=>{
  const data=structuredClone(view('on-topo'));
  data.record.description='Access: Earlier entrance.\n\nContinue past the gate.';
  const html=pt(<RecordDetails view={data} imageUrl={()=>undefined}/>);
  expect(html.split(data.record.description)).toHaveLength(2);
  expect(html.replace(/<details\b[^>]*>.*?<\/details>/gsu,'')).not.toContain('Continue past the gate.');
});

it('keeps held access prose in disclosures and removes active navigation in the standalone view',()=>{
  const data=structuredClone(view('sector'));
  data.record.description='History: Older edition\n\nAccess: Use the old entrance.\n\nContinue past the gate.';
  data.record.information={schemaVersion:1,accessRules:[
    {id:'rockingest:withheld',kind:'SITE_PRACTICE',text:'Check access first'},
    {id:'permit',kind:'PERMISSION',text:'Permit required',mandatory:true,validUntil:'2030-10-10'}]};
  const panel=(section:string)=>pt(<RecordDetails view={data} section={section} onRoute={()=>undefined} imageUrl={()=>undefined}/>);
  const visible=(html:string)=>html.replace(/<details\b[^>]*>.*?<\/details>/gsu,'');
  const facts=panel('details'),access=panel('access');
  expect(facts).toContain(data.record.description);
  expect(visible(facts)).toContain('Older edition');
  expect(visible(facts)).not.toContain('Continue past the gate');
  expect(access).toContain('Park clear of the gate.');
  expect(visible(access)).not.toContain('Park clear of the gate.');
  expect(access).not.toContain('rockexplorer-access-route');
  for(const token of ['Check access first','Permit required','2030-10-10'])expect(visible(access)).toContain(token);
});
