import {markerDisplaySize} from '../src/map/place-artwork.js';
import {describe,expect,it} from 'vitest';
import {placeArtworkModule} from '../scripts/build-place-artwork.mjs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {candidateArtwork,placeArtwork,placeArtworkPresentation} from '../src/map/place-artwork.js';

describe('place artwork',()=>{
  it('marks opportunities without changing saved boulder symbols',()=>{
    expect(candidateArtwork({candidateKind:'BOULDER'})).toBe('MACHINE_BOULDER');
    expect(placeArtworkPresentation.MACHINE_BOULDER.magnifier).toBe(true);
    expect(placeArtwork({kind:'BOULDER'})).toBe('BOULDER');
    expect(placeArtworkPresentation.BOULDER.magnifier).toBe(false);
    expect(placeArtwork({kind:'SEARCH_AREA',prospect:{origin:'IMPORTED'}})).toBe('UNCLASSIFIED');
  });
  it('keeps the generated text module in step with the artwork files',async()=>{
    expect(await readFile(path.resolve(import.meta.dirname,'../src/map/place-artwork-svg.ts'),'utf8')).toBe(await placeArtworkModule());
  });
 it('shrinks markers as the map zooms in so close neighbours stay distinct',()=>{
  for(let zoom=11;zoom<18;zoom++)expect(markerDisplaySize(zoom+1)).toBeLessThan(markerDisplaySize(zoom));
  expect(markerDisplaySize(6)).toBe(44);expect(markerDisplaySize(18)).toBe(28);expect(markerDisplaySize(22)).toBe(28);expect(markerDisplaySize(18,true)).toBe(34);
 });
});
