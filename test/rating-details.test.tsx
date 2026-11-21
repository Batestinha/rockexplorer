import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {RatingDetails} from '../src/RatingDetails.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {resolveRatings} from '../src/climbing/ratings.js';

// 2026-11-21 browser check, both apps: a climb with no grade read "Grau Não registado [Não registado]" (and the same for quality).
const render=(ratings:ReturnType<typeof resolveRatings>)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT"><RatingDetails ratings={ratings}/></ExplorerProvider>)
  .replace(/<[^>]+>/gu,' ').replace(/\s+/gu,' ');
describe('grade and quality rows (2.8.6)',()=>{
  it('nothing recorded reads "Não registado" once per row, with no tag repeating it',()=>{
    const text=render(resolveRatings({kind:'PROBLEM',createdByHuman:true,baseline:null,sourceQuality:null}));
    expect(text).toContain('Grau Não registado Qualidade Não registado');
    expect(text.match(/Não registado/gu)).toHaveLength(2);
  });
  it('an unscaled quality says "escala desconhecida" once, its tag only that it comes from the source',()=>{
    const text=render(resolveRatings({kind:'PROBLEM',createdByHuman:false,baseline:null,sourceQuality:{stars:4}}));
    expect(text).toContain('Qualidade 4 · escala desconhecida Fonte');
    expect(text.match(/escala desconhecida/giu)).toHaveLength(1);
  });
  it('a recorded value keeps the tag that says where it comes from',()=>{
    const text=render(resolveRatings({kind:'PROBLEM',createdByHuman:false,baseline:{system:'Font',value:'6A'},sourceQuality:{stars:2,outOf:3}}));
    expect(text).toContain('6A');expect(text).not.toContain('Não registado');
    expect(text.match(/Fonte/gu)?.length).toBeGreaterThanOrEqual(2);
  });
});
