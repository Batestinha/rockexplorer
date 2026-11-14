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
 it('joins subpixel subdivision edges without an interior seam',async()=>{
  const left='M0 0L127.3 0L127.3 -256L0 -256Z',right='M127.3 0L256 0L256 -256L127.3 -256Z';
  expect((await buildMask([{kind:'land',svg:left},{kind:'land',svg:right}])).kind).toBe('pass');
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
 const poolFor=(rows:unknown[])=>({query:async(sql:string)=>({rows:sql.includes('icnf_overlay_activation')?[{id:'m'}]:rows})});
 it('clips the Spain border even when the basemap tile contains no water',async()=>{
  for(const z of [7,12,19]){
   const clip=new ImageryLandClip(poolFor([{kind:'land',svg:leftHalf}]) as never,{paths:async()=>[]});
   const clipped=await clip.apply(await photo(),z,0,0);
   expect(await alphaAt(clipped,200,100)).toBe(0);expect(await alphaAt(clipped,50,100)).toBe(255);
  }
 });
 it('uses the same boundary mask and map water at the coast',async()=>{
  const clipped=await new ImageryLandClip(poolFor([{kind:'land',svg:leftHalf}]) as never,
   {paths:async()=>['M0 0L64 0L64 256L0 256Z']}).apply(await photo(),7,0,0);
  expect(await alphaAt(clipped,30,100)).toBe(0);expect(await alphaAt(clipped,100,100)).toBe(255);expect(await alphaAt(clipped,200,100)).toBe(0);
 });
 it('passes interior bytes, blanks tiles outside the country, and shares concurrent mask reads',async()=>{
  let reads=0;const source=poolFor([{kind:'land',svg:all}]);
  const pool={query:async(sql:string)=>{reads++;return source.query(sql);}};
  const bytes=await photo(),clip=new ImageryLandClip(pool as never,{paths:async()=>[]});
  const result=await Promise.all(Array.from({length:12},()=>clip.apply(bytes,12,1900,1600)));
  expect(result.every(value=>value===bytes)).toBe(true);expect(reads).toBe(2);
  expect(await clip.apply(bytes,12,1900,1600)).toBe(bytes);expect(reads).toBe(2);
  expect(await alphaAt(await new ImageryLandClip(poolFor([]) as never,{paths:async()=>[]}).apply(bytes,12,1901,1600),100,100)).toBe(0);
 });
 it('uses retained water if the basemap cannot be read',async()=>{
  const clipped=await new ImageryLandClip(poolFor([{kind:'land',svg:all},{kind:'water',svg:leftHalf}]) as never,
   {paths:async()=>{throw Error('archive');}}).apply(await photo(),12,1900,1600);
  expect(await alphaAt(clipped,50,100)).toBe(0);expect(await alphaAt(clipped,200,100)).toBe(255);
 });
 it('retains map-water clipping if the country boundary is temporarily unavailable',async()=>{
  const clipped=await new ImageryLandClip({query:async()=>{throw Error('database');}} as never,
   {paths:async()=>['M0 0L128 0L128 256L0 256Z']}).apply(await photo(),12,1900,1600);
  expect(await alphaAt(clipped,50,100)).toBe(0);expect(await alphaAt(clipped,200,100)).toBe(255);
 });
 it('keeps island coverage on a tile that also contains mainland, without keeping Spain',async()=>{
  // At z0 the island coverage below is the left half; the reviewed mainland is the top-right quarter.
  const mainland='M128 0L256 0L256 -128L128 -128Z';
  const clip=new ImageryLandClip(poolFor([{kind:'land',svg:mainland}]) as never,{paths:async()=>[]},[[-180,-85.05112878,0,85.05112878]]);
  const bytes=await clip.apply(await photo(),0,0,0);
  expect(await alphaAt(bytes,50,200)).toBe(255);expect(await alphaAt(bytes,200,50)).toBe(255);expect(await alphaAt(bytes,200,200)).toBe(0);
  expect(tileLonLatBounds(0,0,0).west).toBe(-180);expect(maskSvg([])).toContain('<svg');
 });
});
