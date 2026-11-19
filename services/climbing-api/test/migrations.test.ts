import {readFile,readdir} from 'node:fs/promises';
import {describe,expect,it} from 'vitest';
import {CLIMBING_MIGRATIONS} from '../src/migrations.js';

describe('owner schema migrations',()=>{
  it('lists every migration file once, in order, and the API pins the last version',async()=>{
    // 2026-11-19: 024 was added without an operator entry, so `operator migrate` stopped at 23 and the
    // rules-5 owner (which requires 24) could not have started on production.
    const files=(await readdir(new URL('../../../db/climbing/',import.meta.url))).filter(name=>name.endsWith('.sql')).sort();
    expect(CLIMBING_MIGRATIONS.map(([,file])=>file)).toEqual(files);
    expect(CLIMBING_MIGRATIONS.map(([version,file])=>[version,Number(file.split('_')[0])])).toEqual(files.map((_,index)=>[index+1,index+1]));
    const main=await readFile(new URL('../src/main.ts',import.meta.url),'utf8');
    expect(main).toContain(`if(version!==${CLIMBING_MIGRATIONS.at(-1)![0]})throw Error('Climbing migration mismatch')`);
  });
});
