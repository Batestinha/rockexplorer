import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {approachDisplayName,givenApproachName,recordDisplayName} from '../src/climbing/approach-name.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import {AccessCard} from '../src/AccessPresentation.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';

// e7 for the user (2026-11-20): 472 of 545 approaches carry Rockingest's placeholder "Approach"; an approach without a name
// of its own reads "Aproximação" / "Aproximação desde <parking>", and a typed name is shown as given.
const t=(key:string,values?:Record<string,string|number>)=>Object.entries(values??{}).reduce((text,[k,v])=>text.replace(`{${k}}`,String(v)),portuguese[key]??key);

describe('unnamed approaches (2.8.2)',()=>{
  it('the placeholder and an empty name are no name; a typed one is kept',()=>{
    for(const name of ['Approach',' Approach ','',null,undefined])expect(givenApproachName(name)).toBeUndefined();
    expect(givenApproachName('Trilho do Forte')).toBe('Trilho do Forte');
    expect(givenApproachName('Approach from the north')).toBe('Approach from the north');
  });
  it('reads "Aproximação desde <parking>" when its start parking is known, else "Aproximação"',()=>{
    expect(approachDisplayName('Approach','P2',t)).toBe('Aproximação desde P2');
    expect(approachDisplayName('',null,t)).toBe('Aproximação');
    expect(approachDisplayName('Trilho do Forte','P2',t)).toBe('Trilho do Forte');
  });
  it('a panel or breadcrumb names an approach by its parking; other kinds keep their own name',()=>{
    expect(recordDisplayName({record:{kind:'APPROACH',name:'Approach',parkingId:'p'},access:[{id:'p',name:'Place P2'}]},t)).toBe('Aproximação desde Place P2');
    expect(recordDisplayName({record:{kind:'SECTOR',name:'Purgatório'}},t)).toBe('Purgatório');
    expect(recordDisplayName({record:{kind:'BOULDER',name:'',printedLabel:'3'}},t)).toBe('Bloco sem nome · 3');
  });
  it('keeps a restricted arrival out of inferred titles, including saved views',()=>{
    const record={kind:'APPROACH',name:'Approach',parkingId:'p'};
    for(const status of ['UNKNOWN','WITHHELD','CLOSED']){
      const access=[{id:'p',name:'Arrival',spatial:{evidenceIds:['rockingest:parking:v1','access:'+status]}}];
      expect(recordDisplayName({record,access},t)).toBe(t('Approach'));
      expect(recordDisplayName({record:{...record,name:'Trail'},access},t)).toBe('Trail');
    }
  });
  it('the access card and the map line show the same name',()=>{
    const html=renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT"><AccessCard kind="approach" name="Approach" parkingName="P2"/></ExplorerProvider>);
    expect(html).toContain('Aproximação desde P2');expect(html).not.toContain('>Approach<');
    const [feature]=accessLineFeatures({id:'a',name:'Approach',parkingName:'P2',coordinates:[[0,0],[1,0]]},'Não verificado','Obsoleto','',
      'Aproximação','Aproximação desde {parking}');
    expect(feature?.properties?.label).toBe('Aproximação desde P2');
    const [typed]=accessLineFeatures({id:'b',name:'Trilho do Forte',parkingName:'P2',coordinates:[[0,0],[1,0]]});
    expect(typed?.properties?.label).toBe('Trilho do Forte');
  });
});

import {ClimbingRecordSchema} from '../src/climbing/model.js';
describe('readers accept an unnamed approach or path segment (2.8.2, a2)',()=>{
  const base=(kind:string)=>({id:'00000000-0000-4000-8000-0000000000aa',revision:1,kind,parentId:null,name:'',description:'',visibility:'PUBLIC',
    stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:kind==='APPROACH'?'00000000-0000-4000-8000-0000000000bb':null,
    parkingId:null,segmentIds:[],line:kind==='PATH_SEGMENT'?{type:'LineString',coordinates:[[0,0],[1,0]]}:null});
  it.each(['APPROACH','PATH_SEGMENT'])('an unnamed %s parses',kind=>{expect(ClimbingRecordSchema.safeParse(base(kind)).success).toBe(true);});
  it.each(['SECTOR','AREA','REGION','PARKING'])('an unnamed %s is still refused',kind=>{
    const parsed=ClimbingRecordSchema.safeParse(base(kind));expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('A container needs a name');
  });
});
