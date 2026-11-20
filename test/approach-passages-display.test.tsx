import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ReactNode} from 'react';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {ApproachPassageBadges,ApproachPassageList,readApproachPassages} from '../src/ApproachPassages.js';
import {accessPassageFeatures,accessPassageMarkers} from '../src/map/access-presentation.js';
import {approachDerived} from '../src/climbing/approach-display.js';
import type {ClimbingRecord} from '../src/climbing/model.js';

// 2.8.1 display of approach passages (a2's 2.8.0 readers; e7 2026-11-20: what is not stated is said, and a committing passage
// shows on the card). A passage accepted but not shown would be worse than none.
const rappel=(extra:Record<string,unknown>={})=>({passageId:'00000000-0000-4000-8000-0000000000a1',kind:'RAPPEL',
  position:{point:null,at:'END',precision:'UNKNOWN'},gear:{},committing:null,direction:'DOWN',evidenceIds:['e1'],origin:'SOURCE',...extra});
const pt=(node:ReactNode)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT">{node}</ExplorerProvider>);

describe('approach passages on cards and in details',()=>{
  it('a rappel the guide only mentions says where, and that its height, rope, harness, anchors and retreat are not stated',()=>{
    const html=pt(<ApproachPassageList passages={readApproachPassages([rappel()])}/>);
    for(const text of ['Rapel','No fim','Altura não indicada','Corda não indicada','Arnês não indicado','Ancoragens não indicadas','Retorno não indicado','A descer'])
      expect(html).toContain(text);
  });
  it('a stated rappel shows its height, rope, harness and anchors, and that it cannot be undone',()=>{
    const html=pt(<ApproachPassageList passages={readApproachPassages([rappel({verticalMetres:25,committing:true,
      position:{point:[-9.4,38.7],at:'ALONG',precision:'APPROXIMATE'},gear:{ropeMetres:50,harness:true,anchors:'FIXED',items:['Prusik']}})])}/>);
    for(const text of ['25 m de altura','Corda 50 m','Arnês','Ancoragens fixas','Sem retorno depois de feita','Prusik'])expect(html).toContain(text);
    expect(html).not.toContain('Ao longo do percurso');
  });
  it('the card shows each passage kind and a committing one says so',()=>{
    const html=pt(<ApproachPassageBadges passages={readApproachPassages([rappel({committing:true}),
      {...rappel(),passageId:'00000000-0000-4000-8000-0000000000a2',kind:'LADDER',committing:false}])}/>);
    expect(html).toContain('Rapel');expect(html).toContain('Escada');expect(html).toContain('Sem retorno');
    expect(pt(<ApproachPassageBadges passages={[]}/>)).toBe('');
  });
});

describe('approach passages on the map and in the walking time',()=>{
  it('a passage with a point is a marker, with a dashed drop to its bottom; one without is a badge only',()=>{
    const markers=accessPassageMarkers(readApproachPassages([rappel({position:{point:[-9.4,38.7],bottom:[-9.4001,38.6999],at:'ALONG',precision:'APPROXIMATE'}}),
      {...rappel(),passageId:'00000000-0000-4000-8000-0000000000a3'}]),{obsolete:true});
    expect(markers).toHaveLength(1);expect(markers[0]).toMatchObject({kind:'RAPPEL',high:true,obsolete:true,bottom:[-9.4001,38.6999]});
    const features=accessPassageFeatures(markers,{RAPPEL:'Rapel'}).features;
    expect(features.map(f=>f.geometry.type)).toEqual(['LineString','Point']);expect(features[1]!.properties).toMatchObject({label:'Rapel',high:true});
  });
  it('v2 metrics: the time shown is the walking time plus the passages\' allowance',()=>{
    const metrics={schemaVersion:2,distanceMetres:1200,toblerSeconds:1500,passageSeconds:600,elevation:{status:'COMPLETE',ascentMetres:80,descentMetres:120}};
    const derived=approachDerived({kind:'APPROACH',characteristics:[],approachMetrics:metrics} as unknown as Pick<ClimbingRecord,'kind'|'characteristics'|'approachClassification'|'approachMetrics'>);
    expect(derived.walk?.seconds).toBe(2100);
  });
});
