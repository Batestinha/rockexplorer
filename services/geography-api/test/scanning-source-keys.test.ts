import {describe,expect,it} from 'vitest';
import {SCANNING_SOURCE_KEYS} from '../src/scanning-source-keys.js';
import {scanningSourceAdapters} from '../src/scanning-source-adapters.js';

describe('scanning source keys for the heavy-work probe',()=>{
  it('name exactly the registered scanning source adapters',()=>{
    expect([...SCANNING_SOURCE_KEYS].sort()).toEqual([...scanningSourceAdapters.keys()].sort());
  });
});
