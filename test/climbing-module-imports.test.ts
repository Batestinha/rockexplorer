import {execFileSync} from 'node:child_process';
import {describe,it,expect} from 'vitest';

describe('independent climbing entry points',()=>{
  // Consumers can import a path schema before the record model. Test each entry
  // in a fresh ESM graph; a shared test process can hide initialization cycles.
  it.each(['approach-network','approach-pathfinding','path-evidence','path-topology'])('loads %s before the model',module=>{
    const url=new URL(`../src/climbing/${module}.ts`,import.meta.url).href;
    expect(()=>execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',`await import(${JSON.stringify(url)})`],
      {cwd:new URL('..',import.meta.url),timeout:10000,stdio:'pipe'})).not.toThrow();
  });
});
