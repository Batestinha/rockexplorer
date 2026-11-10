import {describe,it,expect} from 'vitest';
import {APPROACH_TERMINAL_FREE_METRES,computeApproachTerminal,terminalLine} from '../src/climbing/approach-terminal.js';
import {lineMetres,pointReachesSector,type SectorPolygon} from '../src/map/approach-clip.js';

// About one metre in degrees near 38°N.
const m=(metres:number)=>metres/111_320;
const mx=(metres:number)=>metres/(111_320*Math.cos(38*Math.PI/180));
const x0=-9,y0=38;
// A 100 m square sector whose west edge is at x0+200 m.
const sector=(west=200):SectorPolygon=>({type:'Polygon',coordinates:[[[x0+mx(west),y0-m(50)],[x0+mx(west+100),y0-m(50)],
  [x0+mx(west+100),y0+m(50)],[x0+mx(west),y0+m(50)],[x0+mx(west),y0-m(50)]]]});
const east=(...metres:number[]):[number,number][]=>metres.map(d=>[x0+mx(d),y0]);
const onBorder=(polygon:SectorPolygon,point:readonly number[])=>pointReachesSector(polygon,point);

describe('approach terminal',()=>{
  it('cuts a walk that enters the sector at its first crossing, never rewriting the authored segments',()=>{
    const first=east(0,120),second=east(120,260);
    const computed=computeApproachTerminal([first,second],sector(),{trails:[]});
    expect(computed.terminal.outcome).toBe('CROSSED');expect(computed.terminal.cut!.segment).toBe(1);
    const line=terminalLine([first,second],computed.terminal);
    expect(line.at(-1)![0]).toBeCloseTo(x0+mx(200),9);expect(onBorder(sector(),line.at(-1)!)).toBe(true);
    expect(second.at(-1)![0]).toBeCloseTo(x0+mx(260),9);
  });
  it('leaves a walk that already ends on the border as it is',()=>{
    const computed=computeApproachTerminal([east(0,200)],sector(),{trails:[]});
    expect(computed.terminal.outcome).toBe('ON_BORDER');expect(computed.extension).toBeNull();
  });
  it('finishes a short gap with a straight generated step that starts exactly at the authored end',()=>{
    const walk=east(0,190),computed=computeApproachTerminal([walk],sector(),{trails:[]});
    expect(computed.terminal).toMatchObject({outcome:'EXTENDED',route:'FREE'});
    expect(computed.terminal.gapMetres).toBeCloseTo(10,0);
    expect(computed.extension![0]).toEqual(walk.at(-1));expect(onBorder(sector(),computed.extension!.at(-1)!)).toBe(true);
  });
  it('follows a Rockdev trail passing the end to where it first reaches the sector',()=>{
    // The walk stops 30 m short; a trail runs from beside its end, bending north, into the sector.
    const walk=east(0,170),trail:[number,number][]=[[x0+mx(170),y0+m(3)],[x0+mx(185),y0+m(20)],[x0+mx(230),y0+m(20)]];
    const computed=computeApproachTerminal([walk],sector(),{trails:[trail]});
    expect(computed.terminal).toMatchObject({outcome:'EXTENDED',route:'TRAIL'});
    const end=computed.extension!.at(-1)!;expect(end[0]).toBeCloseTo(x0+mx(200),9);expect(end[1]).toBeCloseTo(y0+m(20),9);
  });
  it('ignores a trail that is more than the snap distance from the end',()=>{
    const trail:[number,number][]=[[x0+mx(170),y0+m(30)],[x0+mx(230),y0+m(30)]];
    expect(computeApproachTerminal([east(0,170)],sector(),{trails:[trail]}).terminal.route).toBe('FREE');
  });
  it('routes over the way network when no trail reaches, within the route bounds',()=>{
    // A 60 m gap: too far for a straight step; the network walks around a 20 m dogleg.
    const walk=east(0,140),connect=(from:[number,number],to:[number,number])=>[from,[x0+mx(170),y0+m(10)],to];
    const computed=computeApproachTerminal([walk],sector(),{trails:[],connect});
    expect(computed.terminal).toMatchObject({outcome:'EXTENDED',route:'OSM'});
    expect(lineMetres(computed.extension!)).toBeLessThanOrEqual(180);
  });
  it('rejects a network route longer than three times the gap and reports the gap unreached',()=>{
    const walk=east(0,140),connect=(from:[number,number],to:[number,number])=>[from,[x0+mx(140),y0+m(200)],to];
    const computed=computeApproachTerminal([walk],sector(),{trails:[],connect});
    expect(computed.terminal.outcome).toBe('UNREACHED');expect(computed.extension).toBeNull();
    expect(computed.terminal.gapMetres).toBeGreaterThan(APPROACH_TERMINAL_FREE_METRES);
  });
  it('never draws a straight line over a gap wider than the free bound',()=>{
    const computed=computeApproachTerminal([east(0,100)],sector(),{trails:[]});
    expect(computed.terminal).toMatchObject({outcome:'UNREACHED',route:null});expect(computed.terminal.gapMetres).toBeCloseTo(100,0);
  });
  it('follows the outline as it moves: a sector that grows past the end turns an extension into a cut',()=>{
    const walk=east(0,190);
    expect(computeApproachTerminal([walk],sector(200),{trails:[]}).terminal.outcome).toBe('EXTENDED');
    const grown=computeApproachTerminal([walk],sector(180),{trails:[]});
    expect(grown.terminal.outcome).toBe('CROSSED');
    expect(terminalLine([walk],grown.terminal).at(-1)![0]).toBeCloseTo(x0+mx(180),9);
  });
  it('reports a walk that starts inside its sector instead of inventing an end',()=>{
    expect(computeApproachTerminal([east(220,260)],sector(),{trails:[]}).terminal.outcome).toBe('STARTS_INSIDE');
  });
  it('keeps the walk whole when a stored cut no longer lies on its segment',()=>{
    const walk=east(0,260);
    expect(terminalLine([walk],{cut:{segment:0,at:[x0+mx(200),y0+m(30)]}})).toHaveLength(2);
  });
});
