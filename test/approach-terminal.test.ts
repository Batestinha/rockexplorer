import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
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
const endMetrics=(input:readonly (readonly number[])[])=>{
  const points:[number,number][]=[[input[0]![0]!,input[0]![1]!]],along=[0];
  for(let i=1;i<input.length&&along.at(-1)!<40;i++){
    const a=input[i-1]!,b=input[i]!,length=lineMetres([a,b]),remaining=40-along.at(-1)!,fraction=Math.min(1,remaining/length);
    if(!length)continue;points.push([a[0]!+(b[0]!-a[0]!)*fraction,a[1]!+(b[1]!-a[1]!)*fraction]);along.push(along.at(-1)!+length*fraction);
  }
  let maxTurn=0,returns=0;
  for(let i=1;i<points.length-1;i++){
    const b=points[i]!;let previous=i-1,next=i+1;
    while(previous>0&&lineMetres([points[previous]!,b])<.3)previous--;
    while(next<points.length-1&&lineMetres([b,points[next]!])<.3)next++;
    const a=points[previous]!,c=points[next]!;if(lineMetres([a,b])<.3||lineMetres([b,c])<.3)continue;
    const x=Math.cos(b[1]*Math.PI/180),h1=Math.atan2(b[1]-a[1],(b[0]-a[0])*x),h2=Math.atan2(c[1]-b[1],(c[0]-b[0])*x);
    const angle=Math.abs(h2-h1)*180/Math.PI;maxTurn=Math.max(maxTurn,angle>180?360-angle:angle);
  }
  for(let j=2;j<points.length;j++)for(let i=0;i<j-1;i++)if(along[j]!-along[i]!>8&&lineMetres([points[i]!,points[j]!])<3)returns++;
  return {maxTurn,returns,excess:along.at(-1)!-lineMetres([points[0]!,points.at(-1)!])};
};
const expectStraightTerminal=(line:readonly (readonly number[])[])=>{
  const metrics=endMetrics(line);expect(metrics.maxTurn).toBeLessThanOrEqual(110);expect(metrics.returns).toBe(0);expect(metrics.excess).toBeLessThanOrEqual(2);
};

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
  it('trims a Rockdev-drawn head hook at a continuous point, preserving the parking and authored geometry',()=>{
    const walk:[number,number][]=[[x0,y0],[x0-mx(6),y0],[x0+mx(70),y0],[x0+mx(200),y0]],before=structuredClone(walk);
    const computed=computeApproachTerminal([walk],sector(),{trails:[]});
    expect(computed.terminal.start).toBeDefined();
    const line=terminalLine([walk],computed.terminal);
    expect(line[0]).toEqual(walk[0]);expect(line.at(-1)).toEqual(walk.at(-1));expect(walk).toEqual(before);
    expect(lineMetres(line)).toBeCloseTo(lineMetres(east(0,200)),4);
    expect(computed.terminal.start!.at[0]).toBeGreaterThan(x0);
    expect(computed.terminal.start!.at[0]).toBeLessThan(x0+mx(70));
    expectStraightTerminal(line);
  });
  it('removes an extension that retraces the authored tail, retaining an exact continuous attachment',()=>{
    const walk:[number,number][]=[...east(0,175),[x0+mx(185),y0+m(6)]],before=structuredClone(walk);
    const extension:[number,number][]=[walk.at(-1)!,...east(175,190,200)];
    const computed=computeApproachTerminal([walk],sector(),{trails:[],connect:()=>extension});
    expect(computed.terminal).toMatchObject({outcome:'EXTENDED',route:'FREE',cut:{segment:0}});
    expect(computed.extension![0]).toEqual(computed.terminal.cut!.at);
    const line=terminalLine([walk,computed.extension!],{...computed.terminal,extensionId:'fixture'});
    expect(line[0]).toEqual(walk[0]);expect(onBorder(sector(),line.at(-1)!)).toBe(true);expect(walk).toEqual(before);
    expect(lineMetres(line)-lineMetres([line[0]!,line.at(-1)!])).toBeLessThan(2);
    expectStraightTerminal([...line].reverse());
  });
  it('corrects both hooks in the captured Barco walk without editing either authored segment',()=>{
    const fixture=JSON.parse(readFileSync(new URL('./fixtures/approach-hooks.json',import.meta.url),'utf8')) as {
      segments:[number,number][][];extension:[number,number][];outline:SectorPolygon};
    const before=structuredClone(fixture.segments);
    const computed=computeApproachTerminal(fixture.segments,fixture.outline,{trails:[],connect:()=>fixture.extension,parkingConnector:true});
    expect(computed.terminal.start).toBeDefined();expect(computed.terminal.cut).not.toBeNull();
    const line=terminalLine([...fixture.segments,computed.extension!],{...computed.terminal,extensionId:'fixture'});
    const old=terminalLine([...fixture.segments,fixture.extension],{cut:null,extensionId:'fixture'});
    expect(line[0]).toEqual(fixture.segments[0]![0]);expect(onBorder(fixture.outline,line.at(-1)!)).toBe(true);
    expect(lineMetres(old)-lineMetres(line)).toBeGreaterThan(15);expect(fixture.segments).toEqual(before);
    // No new reversing turn at either metadata join; the 11 m out-and-back tail is absent.
    expect(computed.extension![0]).toEqual(computed.terminal.cut!.at);expect(computed.extension).toHaveLength(2);
    expectStraightTerminal(line);expectStraightTerminal([...line].reverse());
  });
  it('stops a shortened free end at the first crossing of a concave sector',()=>{
    const p=(x:number,y:number):[number,number]=>[x0+mx(x),y0+m(y)];
    const concave:SectorPolygon={type:'Polygon',coordinates:[[[200,-6],[220,-6],[220,6],[200,6],[200,4],[218,4],[218,-4],[200,-4],[200,-6]].map(([x,y])=>p(x!,y!))]};
    const walk=[p(100,-9),p(208,-9),p(198,-9),p(198,0),p(216,0)];
    const computed=computeApproachTerminal([walk],concave,{trails:[],connect:()=>[p(216,0),p(218,0)]});
    expect(computed.terminal.cut).not.toBeNull();
    expect(computed.extension!.at(-1)![1]).toBeCloseTo(y0-m(6),9);
    expect(computed.extension!.at(-1)).not.toEqual(p(218,0));
  });
  it('ignores a stale start and drops an extension whose attachment no longer matches the retained end',()=>{
    const walk=east(0,190),extension=east(180,200);
    expect(terminalLine([walk],{cut:null,start:{segment:0,at:[x0+mx(30),y0+m(20)]}})).toEqual(walk);
    expect(terminalLine([walk,extension],{cut:null,extensionId:'stale'})).toEqual(walk);
  });
  it('preserves bounded Outão trail curvature without hiding a reversal behind a centimetre snap',()=>{
    const fixtures=JSON.parse(readFileSync(new URL('./fixtures/approach-hooks-outao.json',import.meta.url),'utf8')) as {
      segments:[number,number][][];extension:[number,number][];outline:SectorPolygon}[];
    for(const fixture of fixtures){
      const before=structuredClone(fixture.segments),computed=computeApproachTerminal(fixture.segments,fixture.outline,{trails:[],connect:()=>fixture.extension});
      const line=terminalLine([...fixture.segments,computed.extension!],{...computed.terminal,extensionId:'fixture'});
      for(const endpoint of [line,[...line].reverse()]){
        const metrics=endMetrics(endpoint);expect(metrics.maxTurn).toBeLessThanOrEqual(110);expect(metrics.returns).toBe(0);
      }
      expect(onBorder(fixture.outline,line.at(-1)!)).toBe(true);expect(fixture.segments).toEqual(before);
      expect(lineMetres(computed.extension!)).toBeLessThanOrEqual(40);
      // The authored trail still bends: a global straightness target must not extend the bounded endpoint trim.
      const residual=fixtures.indexOf(fixture)===0?endMetrics(line):endMetrics([...line].reverse());
      expect(residual.excess).toBeGreaterThan(2);
    }
  });

});
