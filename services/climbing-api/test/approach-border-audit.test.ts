import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {newSourceRecord,resolveRecordState,type RecordState} from '../../../src/climbing/record-state.js';
import type {ApproachTerminal} from '../../../src/climbing/approach-terminal.js';
import type {ClimbingRecord} from '../../../src/climbing/model.js';
import type {SectorPolygon} from '../../../src/map/approach-clip.js';
import {emptySourceFields} from '../src/source-record.js';
import {auditApproachBorders} from '../src/approach-border-audit.js';
import type {PublishedOutline} from '../src/approach-terminals.js';

// 2.4.6, the owner's border audit on Ponta Atlântica's live shapes (the user via e7, 2026-11-20).
type Fixture={sectorId:string;outline:SectorPolygon;approaches:{id:string;name:string;terminal:ApproachTerminal|null;
  segments:{id:string;generated:boolean;line:[number,number][]}[]}[]};
const fixture=JSON.parse(readFileSync(new URL('../../../test/fixtures/ponta-atlantica-approaches.json',import.meta.url),'utf8')) as Fixture;
const SOURCE='4f643465-c4a3-40e7-9366-c5afbcea65b8';
function imported(id:string,kind:ClimbingRecord['kind'],name:string,extra:Record<string,unknown>={},derivations?:Record<string,unknown>):RecordState{
  const fields=emptySourceFields(kind,name) as Record<string,unknown>;
  Object.assign(fields,{stage:'DEVELOPMENT_ADVANCED',sources:[{sourceId:SOURCE,subjectId:id}],...extra});
  const state=newSourceRecord(id,{key:`rocksuite:${SOURCE}:${id}`,revision:1,withdrawn:false,fields:fields as never,claimIds:[]});
  if(!derivations)return state;
  const next={...state,derivations:{...state.derivations,...derivations}} as RecordState;return {...next,record:resolveRecordState(next)};
}
function ponta(change:(terminal:ApproachTerminal,id:string)=>ApproachTerminal=t=>t){
  const graph=new Map<string,RecordState>();
  graph.set(fixture.sectorId,imported(fixture.sectorId,'SECTOR','Ponta Atlântica'));
  for(const a of fixture.approaches){
    for(const s of a.segments)graph.set(s.id,imported(s.id,'PATH_SEGMENT','Walk',{line:{type:'LineString',coordinates:s.line}}));
    graph.set(a.id,imported(a.id,'APPROACH',a.name,{sectorId:fixture.sectorId,segmentIds:a.segments.map(s=>s.id)},
      a.terminal?{approachTerminal:change(a.terminal,a.id)}:undefined));
  }
  const sha=fixture.approaches.find(a=>a.terminal)!.terminal!.outlineSha256;
  return {graph,outlines:new Map<string,PublishedOutline>([[fixture.sectorId,{footprint:fixture.outline,sha256:sha}]])};
}

describe('approach border audit',()=>{
  it('passes Ponta Atlântica: six drawn walks end on the border or are marked short; the walk inside is not drawn',()=>{
    const {graph,outlines}=ponta(),audit=auditApproachBorders(graph,outlines);
    expect(audit.failures).toEqual([]);expect(audit.ok).toBe(true);
    expect(audit.approaches).toBe(7);expect(audit.drawn).toBe(6);expect(audit.notDrawn).toEqual({STARTS_INSIDE:1});
    expect(audit.endsShort.map(e=>[e.approachId.slice(0,8),Math.round(e.metres!)])).toEqual([['ab7c24b3',170]]);
    expect(audit.outcomes).toEqual({CROSSED:4,EXTENDED:1,UNREACHED:1,STARTS_INSIDE:1});
  });
  it('treats a walk whose arrival is followed by a sub-5 cm tail as on the border, and a longer tail as entering',()=>{
    const tail=(metres:number)=>{const {graph,outlines}=ponta(),ext=fixture.approaches.find(a=>a.id.startsWith('45861d0d'))!.segments.at(-1)!;
      const state=graph.get(ext.id)!,line=state.record.line!.coordinates,[x,y]=line.at(-1)!,step=metres/111_320;
      const next={...state,contributions:state.contributions.map(c=>({...c,fields:{...c.fields,line:{type:'LineString' as const,coordinates:[...line,[x,y-step] as [number,number]]}}}))};
      graph.set(ext.id,{...next,record:resolveRecordState(next)});return auditApproachBorders(graph,outlines);};
    expect(tail(0.01).failures).toEqual([]);
    expect(tail(3).failures.map(f=>[f.approachId.slice(0,8),f.problem])).toEqual([['45861d0d','ENTERS_BEFORE_END']]);
  });
  it('fails loudly when a stored cut no longer lands on the drawn walk (core then draws nothing)',()=>{
    const {graph,outlines}=ponta((t,id)=>id.startsWith('12e44765')?{...t,cut:{...t.cut!,at:[t.cut!.at[0]+0.0001,t.cut!.at[1]]}}:t);
    const audit=auditApproachBorders(graph,outlines);
    expect(audit.ok).toBe(false);
    expect(audit.failures.map(f=>[f.approachId.slice(0,8),f.problem,f.drawn])).toEqual([['12e44765','CUT_MISSED',false]]);
  });
  it('fails loudly on an end stored against an older outline, and on a walk that stops short without a stored gap',()=>{
    const {graph}=ponta(),stale=auditApproachBorders(graph,new Map([[fixture.sectorId,{footprint:fixture.outline,sha256:'b'.repeat(64)}]]));
    expect(stale.ok).toBe(false);expect(new Set(stale.failures.map(f=>f.problem))).toEqual(new Set(['OUTLINE_STALE']));
    const unmeasured=ponta((t,id)=>id.startsWith('ab7c24b3')?{...t,outcome:'ON_BORDER',gapMetres:null}:t),audit=auditApproachBorders(unmeasured.graph,unmeasured.outlines);
    expect(audit.failures.map(f=>[f.approachId.slice(0,8),f.problem])).toEqual([['ab7c24b3','ENDS_OFF_BORDER']]);
  });
});
