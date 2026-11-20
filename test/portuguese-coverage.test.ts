import {describe,it,expect} from 'vitest';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {portuguese} from '../src/portuguese.js';

// Portuguese pages showed core strings in English when neither the core nor an application translated them (a2's Cabo
// probe, 2026-11-20: "Qualidade 4 · scale unknown"). Every literal the shared UI translates has the core's own Portuguese;
// in Portuguese it wins over an application's dictionary, so both applications read the same.
function sources(dir:string):string[]{
  return readdirSync(dir).flatMap(name=>{const path=join(dir,name);return statSync(path).isDirectory()?sources(path):/\.tsx?$/u.test(name)?[path]:[];});
}
describe('core Portuguese coverage',()=>{
  it('translates every literal the shared UI passes to t()',()=>{
    const missing=new Set<string>();
    for(const file of sources(join(__dirname,'..','src'))){
      if(file.endsWith('portuguese.ts'))continue;
      for(const match of readFileSync(file,'utf8').matchAll(/\bt\(\s*(['"])((?:(?!\1)[^\\]|\\.)+)\1/gu)){
        const key=match[2]!.replace(/\\(['"\\])/gu,'$1');if(portuguese[key]===undefined)missing.add(key);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});
