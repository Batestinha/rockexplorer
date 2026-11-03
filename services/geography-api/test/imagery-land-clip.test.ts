import sharp from 'sharp';
import {describe,it,expect} from 'vitest';
import {ImageryLandClip,buildMask,clipToMask,maskSvg,tileLonLatBounds} from '../src/imagery-land-clip.js';
const photo=()=>sharp({create:{width:256,height:256,channels:3,background:{r:10,g:80,b:20}}}).png().toBuffer();
const alphaAt=async(bytes:Buffer,x:number,y:number)=>{const {data,info}=await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject:true});return data[(y*info.width+x)*info.channels+3];};
// ST_AsSVG negates y, so the tile's top-left quarter (0..128) is written with negative y.
const leftHalf='M 0 0 L 128 0 L 128 -256 L 0 -256 Z',all='M 0 0 L 256 0 L 256 -256 L 0 -256 Z',corner='M 0 0 L 64 0 L 64 -64 L 0 -64 Z';
describe('imagery land clip',()=>{
 it('passes a tile that is all land, and blanks one with no land',async()=>{
  expect((await buildMask([{kind:'land',svg:all}])).kind).toBe('pass');
  expect((await buildMask([])).kind).toBe('empty');
  expect((await buildMask([{kind:'land',svg:all},{kind:'water',svg:all}])).kind).toBe('empty');
 });
 it('cuts photo pixels over water and outside land',async()=>{
  const bytes=await photo(),mask=await buildMask([{kind:'land',svg:leftHalf},{kind:'water',svg:corner}]);expect(mask.kind).toBe('mask');
  const clipped=await clipToMask(bytes,mask);
  expect(await alphaAt(clipped,200,100)).toBe(0);
  expect(await alphaAt(clipped,30,30)).toBe(0);
  expect(await alphaAt(clipped,100,200)).toBe(255);
 });
 it('smooths the edge rather than stepping it',async()=>{
  const diagonal='M 0 0 L 256 -256 L 0 -256 Z',clipped=await clipToMask(await photo(),await buildMask([{kind:'land',svg:diagonal}]));
  const {data,info}=await sharp(clipped).ensureAlpha().raw().toBuffer({resolveWithObject:true});let partial=0;
  for(let i=info.channels-1;i<data.length;i+=info.channels)if(data[i]!>0&&data[i]!<255)partial++;
  expect(partial).toBeGreaterThan(100);
 });
 it('returns the same bytes for an interior tile, and never loses the photo on failure',async()=>{
  const bytes=await photo();expect(await clipToMask(bytes,{kind:'pass'})).toBe(bytes);
  const failing=new ImageryLandClip({query:async()=>{throw Error('down');}} as never);
  expect(await failing.apply(bytes,12,1900,1600)).toBe(bytes);
 });
 it('cuts at every zoom, including the closest',async()=>{
  const pool={query:async(sql:string)=>({rows:sql.includes('ST_Extent')?[{id:'m',extent:'BOX(-9.79 36.73,-6.18 42.15)'}]:[{kind:'land',svg:leftHalf}]})};
  const z=19,n=2**z,x=Math.floor((-9.1+180)/360*n),y=Math.floor((1-Math.asinh(Math.tan(38.44*Math.PI/180))/Math.PI)/2*n);
  const clipped=await new ImageryLandClip(pool as never).apply(await photo(),z,x,y);
  expect(await alphaAt(clipped,200,100)).toBe(0);expect(await alphaAt(clipped,50,100)).toBe(255);
 });
 it('cuts where the map draws water and keeps land the official mask would have removed',async()=>{
  const queries:string[]=[];const pool={query:async(sql:string)=>{queries.push(sql);return {rows:sql.includes('ST_Extent')?[{id:'m',extent:'BOX(-9.79 36.73,-6.18 42.15)'}]:[{kind:'land',svg:all}]};}};
  const z=15,n=2**z,x=Math.floor((-9.43+180)/360*n),y=Math.floor((1-Math.asinh(Math.tan(38.69*Math.PI/180))/Math.PI)/2*n);
  const clipped=await new ImageryLandClip(pool as never,{paths:async()=>['M0 0L128 0L128 256L0 256Z']}).apply(await photo(),z,x,y);
  expect(await alphaAt(clipped,50,100)).toBe(0);expect(await alphaAt(clipped,200,100)).toBe(255);
  expect(queries.at(-1)).toContain('ST_Buffer');expect(queries.at(-1)).not.toContain('ORDER BY kind');
 });
 it('serves the photo when the map water cannot be read',async()=>{
  const pool={query:async(sql:string)=>({rows:sql.includes('ST_Extent')?[{id:'m',extent:'BOX(-9.79 36.73,-6.18 42.15)'}]:[{kind:'land',svg:all}]})};
  const z=15,n=2**z,x=Math.floor((-9.43+180)/360*n),y=Math.floor((1-Math.asinh(Math.tan(38.69*Math.PI/180))/Math.PI)/2*n),bytes=await photo();
  expect(await new ImageryLandClip(pool as never,{paths:async()=>{throw Error('archive');}}).apply(bytes,z,x,y)).toBe(bytes);
 });
 it('leaves tiles beyond the mask, such as Madeira, alone without reading parts',async()=>{
  let reads=0;const pool={query:async(sql:string)=>{reads++;return {rows:sql.includes('ST_Extent')?[{id:'m',extent:'BOX(-9.79 36.73,-6.18 42.15)'}]:[]};}};
  const bytes=await photo(),clip=new ImageryLandClip(pool as never);
  expect(await clip.apply(bytes,12,1861,1656)).toBe(bytes);expect(reads).toBe(1);
  expect(tileLonLatBounds(0,0,0).west).toBe(-180);expect(maskSvg([])).toContain('<svg');
 });
});
