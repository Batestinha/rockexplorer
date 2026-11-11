import {LEGEND_SYMBOL_SIZE,markerDisplaySize} from '../src/map/place-artwork.js';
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
 it('keeps map and legend artwork equally legible at every zoom',()=>{
  for(let zoom=0;zoom<=24;zoom++)expect(markerDisplaySize(zoom)).toBe(LEGEND_SYMBOL_SIZE);
  expect(markerDisplaySize(18,true)).toBe(Math.round(LEGEND_SYMBOL_SIZE*1.2));
 });
});
