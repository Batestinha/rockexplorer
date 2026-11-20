import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {renderToStaticMarkup} from 'react-dom/server';
import {ExplorerProvider,useExplorerLanguage} from '../src/ExplorerProvider.js';
import {RecordDetails} from '../src/RecordDetails.js';
import {ClimbingRecordSchema,type ApproachMetrics,type ClimbingRecord,type RecordFields} from '../src/climbing/model.js';
import {approachDerived} from '../src/climbing/approach-display.js';
import {orderedAccessLines,accessLineFeatures,type ExplorerApproachLine} from '../src/map/access-presentation.js';
import type {RecordViewV2} from '../src/climbing/record-view.js';

// 2.4.5 (e7's browser check after the derivations flip, 2026-11-20): Rockdev painted a non-preferred walk over the
// preferred one where they share a stretch, and the sector's access cards showed "Not recorded" for walks the owner had
// measured. Core now owns both: the paint order and one function for every place an approach's values are shown.
const sector=randomUUID();
const fields=(kind:RecordFields['kind'],name:string,extra:Partial<RecordFields>={}):RecordFields=>({kind,name,description:'',parentId:null,
  visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
  spatial:{point:{type:'Point',coordinates:[-9.4959,38.7875]},footprint:null,horizontalUncertaintyMetres:null,precision:'APPROXIMATE',evidenceIds:[]},
  sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const metrics=(extra:Partial<ApproachMetrics>={}):ApproachMetrics=>({schemaVersion:1,distanceMetres:1240,
  elevation:{status:'COMPLETE',ascentMetres:84,descentMetres:131,steepestGradePercent:38,gradeWindowMetres:30,sampledFraction:1},
  steepnessStars:1,exposure:{rating:'MODERATE',highMetres:0,moderateMetres:60,sampledFraction:1},safetyStars:2,toblerSeconds:1488,
  basis:{method:'APPROACH_DERIVATIONS_V1',demSourceId:'dgt-mainland-topographic-terrain',demSha256:'6d1ba036a32b26260be58df97ab7ea82a38c2b4a7d3312bb240c249730e5731e',
    slopeMethod:'DTM_DERIVED_10M',walkSha256:'a'.repeat(64)},...extra});
const approach=(name:string,extra:Partial<ClimbingRecord>={}):ClimbingRecord=>ClimbingRecordSchema.parse({id:randomUUID(),revision:1,
  ...fields('APPROACH',name,{sectorId:sector,segmentIds:[randomUUID()]}),...extra});
const view=(access:ClimbingRecord[]):RecordViewV2=>({contract:'rocksuite.record-view.v2',
  record:ClimbingRecordSchema.parse({id:sector,revision:1,...fields('SECTOR','Praia da Aroeira')}),media:[],ancestors:[],
  counts:{climbs:0,problems:0,routes:0,pitches:0} as RecordViewV2['counts'],credits:[],children:[],access,
  capabilities:{editFactsIn:'ROCKDEV',voteIn:'ROCKDB',editStartingGrade:false,editQuality:false},unresolvedSourceFields:[],possibleDuplicates:[]});
const render=(v:RecordViewV2)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB">
  <RecordDetails view={v} section="access" imageUrl={()=>undefined}/></ExplorerProvider>);
const card=(html:string,id:string)=>{const start=html.indexOf(`id="access-approach-${id}"`);expect(start).toBeGreaterThan(-1);
  const end=html.indexOf('</article>',start);return html.slice(start,end);};

describe('approach paint order',()=>{
  const line=(id:string,extra:Partial<ExplorerApproachLine>={}):ExplorerApproachLine=>({id,name:id,coordinates:[[0,0],[1,1]],...extra});
  it('paints the preferred approach last and obsolete ones first, whatever order the adapter supplies',()=>{
    const preferred=line('preferred',{preferred:true}),other=line('other'),old=line('old',{obsolete:true}),second=line('second');
    for(const input of [[preferred,other,old,second],[old,preferred,second,other],[second,other,preferred,old]]){
      const order=orderedAccessLines(input).map(l=>l.id);
      expect(order[0]).toBe('old');expect(order.at(-1)).toBe('preferred');
      // Lines of one rank keep the adapter's order.
      expect(order.filter(id=>id==='other'||id==='second')).toEqual(input.map(l=>l.id).filter(id=>id==='other'||id==='second'));
    }
  });
  it('never paints an obsolete walk as preferred, even if it was ranked preferred',()=>{
    const marked=line('marked',{preferred:true,obsolete:true}),plain=line('plain');
    expect(orderedAccessLines([plain,marked]).map(l=>l.id)).toEqual(['marked','plain']);
    expect(accessLineFeatures(marked).every(f=>f.properties?.preferred===false)).toBe(true);
  });
});

describe('approach values on the access cards',()=>{
  it('shows the owner-computed distance, steepness, safety and walking time, labelled computed, and tags the preferred walk',()=>{
    const preferred=approach('Acesso Praia da Aroeira',{approachMetrics:metrics(),approachPreference:{preferred:true,tier:1,revision:2,basis:'SINGLE_CANDIDATE'}});
    const other=approach('acesso Espigão',{approachMetrics:metrics({distanceMetres:900,toblerSeconds:900}),
      approachPreference:{preferred:false,tier:null,revision:2,basis:'NOT_CANDIDATE'}});
    const html=render(view([preferred,other]));
    const first=card(html,preferred.id),second=card(html,other.id);
    expect(first).toContain('data-preferred="true"');expect(first).toContain('Preferred approach');
    expect(second).not.toContain('data-preferred');expect(second).not.toContain('Preferred approach');
    for(const text of [first,second]){
      expect(text).not.toContain('Not recorded');
      expect(text).toContain('Computed');
      expect(text).toMatch(/Walking time ≈ \d+ min · Elevation gain 84 m · Elevation loss 131 m/u);
    }
    expect(first).toContain('Walking time ≈ 25 min');
    // Distance, steepness and safety each carry the computed label (three characteristics plus the walk line).
    expect((first.match(/>Computed</gu)??[]).length).toBe(4);
    expect(first).toContain('1240');
  });
  it('never tags an obsolete approach preferred, and an approach without metrics stays "Not recorded"',()=>{
    const obsolete=approach('Old walk',{approachPreference:{preferred:true,tier:1,revision:1},
      obsolete:{reason:'LEGACY_PIPELINE',since:'2026-11-20T01:09:14.135Z',sourceIds:[randomUUID()]}});
    const html=render(view([obsolete]));const text=card(html,obsolete.id);
    expect(text).not.toContain('data-preferred');expect(text).not.toContain('Preferred approach');
    expect(text).toContain('Not recorded');expect(text).not.toContain('Computed');
  });
  it('says on the card when a walk stops short of its sector or starts inside it (2.4.6)',()=>{
    const terminal=(extra:Record<string,unknown>)=>({cut:null,extensionId:null,route:null,gapMetres:null,outlineSha256:'c'.repeat(64),...extra});
    const short=approach('Acesso Ponta Atlantica 1',{approachTerminal:terminal({outcome:'UNREACHED',gapMetres:169.76}) as ClimbingRecord['approachTerminal']});
    const inside=approach('Acesso Tsunami',{approachTerminal:terminal({outcome:'STARTS_INSIDE'}) as ClimbingRecord['approachTerminal']});
    const html=render(view([short,inside]));
    expect(card(html,short.id)).toContain('Ends 170 m short of the sector');
    expect(card(html,short.id)).toContain('Reported to the source for correction');
    expect(card(html,inside.id)).toContain('Starts inside the sector: not drawn on the map');
    // The Portuguese interface fills the gap in.
    const pt=renderToStaticMarkup(<ExplorerProvider t={k=>({'Ends {metres} m short of the sector':'Termina a {metres} m do setor'} as Record<string,string>)[k]??k} locale="pt-PT">
      <RecordDetails view={view([short])} section="access" imageUrl={()=>undefined}/></ExplorerProvider>);
    expect(pt).toContain('Termina a 170 m do setor');
  });
  it('gives the map the translated ends-short template with its {metres} placeholder (MapView passes t(...) unfilled)',()=>{
    function Label(){const {t}=useExplorerLanguage();return <>{t('Ends {metres} m short of the sector')}</>;}
    expect(renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT"><Label/></ExplorerProvider>)).toBe('Termina a {metres} m do setor');
    expect(renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB"><Label/></ExplorerProvider>)).toBe('Ends {metres} m short of the sector');
  });
  it('lets a person or the source win: a stated distance is not labelled computed, a direct steepness replaces the stars',()=>{
    const r=approach('Stated',{approachMetrics:metrics(),
      characteristics:[{key:'APPROACH_STEEPNESS',valueSchemaVersion:1,value:{stars:3}}] as ClimbingRecord['characteristics']});
    const derived=approachDerived(r);
    expect(derived.characteristics.map(c=>c.key)).toEqual(['APPROACH_DISTANCE','APPROACH_SAFETY']);
    expect([...derived.computed].sort()).toEqual(['APPROACH_DISTANCE','APPROACH_SAFETY']);
    expect(derived.walk).toEqual({seconds:1488,ascentMetres:84,descentMetres:131});
    expect(approachDerived(approach('Estimated'),640).computed.size).toBe(0);
    expect(approachDerived(approach('Estimated'),640).distanceMetres).toBe(640);
  });
});
