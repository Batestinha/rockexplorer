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
  // 2.8.6: a key chosen by a condition, t(failed?'Topo processing failed':'Original topo · processing incomplete'), stayed in
  // English on both apps' Portuguese pages (11-21). Every literal branch of t()'s first argument has the core's Portuguese.
  it('translates every literal a condition picks inside t()',()=>{
    const missing=new Set<string>();
    for(const file of sources(join(__dirname,'..','src'))){
      if(file.endsWith('portuguese.ts'))continue;
      const text=readFileSync(file,'utf8');
      for(const call of text.matchAll(/\bt\(/gu)){
        const argument=firstArgument(text,call.index!+call[0].length);if(!argument.includes('?'))continue;
        // A literal after a ternary "?" or ":" is a key; one after "??" is a map lookup's default (t(LABELS[x??'UNKNOWN'])), not a key.
        for(const branch of argument.matchAll(/(?:(?<!\?)\?(?![?.])|:)\s*(['"])((?:(?!\1)[^\\]|\\.)+)\1/gu)){
          const key=branch[2]!.replace(/\\(['"\\])/gu,'$1');if(portuguese[key]===undefined)missing.add(key);
        }
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});

/** The source text of a call's first argument: up to the top-level comma or closing parenthesis, skipping strings. */
function firstArgument(text:string,start:number):string{
  let depth=0,quote:string|undefined;
  for(let i=start;i<text.length;i++){
    const c=text[i]!;
    if(quote){if(c==='\\')i++;else if(c===quote)quote=undefined;continue;}
    if(c==='\''||c==='"'||c==='`')quote=c;
    else if(c==='('||c==='['||c==='{')depth++;
    else if(c===')'||c===']'||c==='}'){if(!depth)return text.slice(start,i);depth--;}
    else if(c===','&&!depth)return text.slice(start,i);
  }
  return text.slice(start);
}
