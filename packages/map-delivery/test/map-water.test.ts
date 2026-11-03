import {describe,expect,it} from 'vitest';
import Pbf from 'pbf';
import {mapWaterPaths} from '../src/map-water.js';
// A minimal MVT: one "water" layer holding one square polygon and one line, extent 4096.
const zigzag=(n:number)=>(n<<1)^(n>>31);
const command=(id:number,count:number)=>(id&7)|(count<<3);
const square=[command(1,1),zigzag(0),zigzag(0),command(2,3),zigzag(2048),zigzag(0),zigzag(0),zigzag(2048),zigzag(-2048),zigzag(0),command(7,1)];
const line=[command(1,1),zigzag(0),zigzag(0),command(2,1),zigzag(100),zigzag(100)];
const tile=()=>{const pbf=new Pbf();pbf.writeMessage(3,(_:unknown,p:Pbf)=>{p.writeVarintField(15,2);p.writeStringField(1,'water');
  p.writeMessage(2,(_a:unknown,f:Pbf)=>{f.writeVarintField(3,3);f.writePackedVarint(4,square);},null);
  p.writeMessage(2,(_a:unknown,f:Pbf)=>{f.writeVarintField(3,2);f.writePackedVarint(4,line);},null);
  p.writeVarintField(5,4096);},null);return pbf.finish();};
describe('map water paths',()=>{
  it('keeps polygons, drops lines, and scales to the tile',()=>{
    expect(mapWaterPaths(tile(),15,15,0,0)).toEqual(['M0.0 0.0L128.0 0.0L128.0 128.0L0.0 128.0L0.0 0.0Z']);
  });
  it('shifts an overzoomed parent tile into the requested child',()=>{
    expect(mapWaterPaths(tile(),15,16,1,1)).toEqual(['M-256.0 -256.0L0.0 -256.0L0.0 0.0L-256.0 0.0L-256.0 -256.0Z']);
  });
});
