import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {presentApproachSections} from '../src/climbing/access-presentation.js';
import {segmentWalk,type ApproachSection} from '../src/climbing/approach-network.js';
import {approachBorderCheck,computeApproachTerminal,nearestOnOutline,type ApproachTerminal} from '../src/climbing/approach-terminal.js';
import {accessLineFeatures} from '../src/map/access-presentation.js';
import type {SectorPolygon} from '../src/map/approach-clip.js';

// 2.4.6, the user via e7 on Ponta Atlântica (acbe561a, 2026-11-20): "these approaches doesnt seem to have been duely
// verified". The live shapes (outline and each walk's segments, coordinates only) as the owner held them at 08:5x.
type Fixture={outline:SectorPolygon;approaches:{id:string;name:string;terminal:ApproachTerminal|null;
  segments:{id:string;generated:boolean;line:[number,number][];sections:[number,number][][]|null}[]}[]};
const fixture=JSON.parse(readFileSync(new URL('./fixtures/ponta-atlantica-approaches.json',import.meta.url),'utf8')) as Fixture;
const byId=(prefix:string)=>fixture.approaches.find(a=>a.id.startsWith(prefix))!;
// The presentation's parts: each segment's sections as drawn (their modes do not change the geometry checked here).
const parts=(a:Fixture['approaches'][number])=>a.segments.map(s=>(s.sections??[s.line]).map((coordinates):ApproachSection=>({mode:'FREE',coordinates})));
const walks=(a:Fixture['approaches'][number],authoredOnly=true)=>(authoredOnly&&a.terminal?.extensionId?a.segments.slice(0,-1):a.segments)
  .map(s=>segmentWalk({line:{coordinates:s.line},...(s.sections?{pathSections:s.sections.map(coordinates=>({coordinates}))}:{})})!);

describe('Ponta Atlântica: every drawn approach ends on its sector border',()=>{
  it('cuts each walk that crosses the outline at its first crossing, though the delivered segments run up to 246 m inside',()=>{
    const crossed=fixture.approaches.filter(a=>a.terminal?.outcome==='CROSSED');
    expect(crossed.map(a=>a.id.slice(0,8)).sort()).toEqual(['12e44765','c94636f5','dad6f773','f8f512cc']);
    for(const a of crossed){
      // The delivered walk enters the sector before its end: drawn whole, it would run past the border.
      const raw=walks(a).flatMap((w,i)=>i?w.slice(1):w);
      expect(approachBorderCheck(raw,fixture.outline)).toMatchObject({ok:false,problem:'ENTERS_BEFORE_END'});
      const presented=presentApproachSections(parts(a),a.terminal)!;
      expect(presented,a.id).toBeDefined();
      expect(approachBorderCheck(presented.coordinates,fixture.outline),a.id).toEqual({ok:true});
    }
  });
  it('computes the cut on the walk as drawn: the planner and the presentation read one canonical walk',()=>{
    for(const a of fixture.approaches.filter(a=>a.terminal?.outcome==='CROSSED')){
      const computed=computeApproachTerminal(walks(a),fixture.outline,{trails:[]}).terminal;
      expect(computed.outcome).toBe('CROSSED');
      expect(computed.cut!.segment).toBe(a.terminal!.cut!.segment);
      const [x,y]=computed.cut!.at,[sx,sy]=a.terminal!.cut!.at;
      expect(Math.hypot((x-sx)*Math.cos(y*Math.PI/180),y-sy)*111_320).toBeLessThan(.05);
    }
  });
  it('never answers a cut that misses the drawn walk with the whole walk: nothing is drawn',()=>{
    const a=byId('f8f512cc'),[x,y]=a.terminal!.cut!.at;
    const missed={...a.terminal!,cut:{...a.terminal!.cut!,at:[x+0.00002,y] as [number,number]}};
    expect(presentApproachSections(parts(a),missed)).toBeUndefined();
  });
  it('does not draw a walk that starts inside its sector (Acesso Tsunami e4e97be4)',()=>{
    const a=byId('e4e97be4');expect(a.terminal?.outcome).toBe('STARTS_INSIDE');
    expect(presentApproachSections(parts(a),null)).toBeDefined();
    expect(presentApproachSections(parts(a),a.terminal)).toBeUndefined();
  });
  it('keeps the finished walk (EXTENDED 45861d0d) on the border',()=>{
    const a=byId('45861d0d'),presented=presentApproachSections(parts(a),a.terminal)!;
    expect(approachBorderCheck(presented.coordinates,fixture.outline)).toEqual({ok:true});
  });
  it('draws a walk that stops short (UNREACHED ab7c24b3, ~170 m) as delivered, marked with its gap, never bridged by a straight line',()=>{
    const a=byId('ab7c24b3');expect(a.terminal?.outcome).toBe('UNREACHED');
    const presented=presentApproachSections(parts(a),a.terminal)!;
    const check=approachBorderCheck(presented.coordinates,fixture.outline);
    expect(check).toMatchObject({ok:false,problem:'ENDS_OFF_BORDER'});
    expect(Math.abs((check as {metres:number}).metres-a.terminal!.gapMetres!)).toBeLessThan(1);
    expect(nearestOnOutline(fixture.outline,presented.coordinates.at(-1)!)!.distance).toBeGreaterThan(150);
    // No owner segment was added: the walk ends where its producer ended it.
    expect(presented.coordinates).toHaveLength(walks(a).flat().length-walks(a).length+1);
    const labels=accessLineFeatures({id:a.id,name:a.name,coordinates:presented.coordinates as [number,number][],endsShortMetres:a.terminal!.gapMetres!},
      'Unverified','Obsolete','Termina a {metres} m do setor').map(f=>f.properties?.label);
    expect(labels).toContain(`${a.name} · Termina a 170 m do setor`);
  });
});
