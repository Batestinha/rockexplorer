import {describe,it,expect} from 'vitest';
import {HeapTrough} from '../src/heap-trough.js';

// r2111 (e7/b9 2026-11-22): the memory line's trough is the lowest heapUsed of the rolling window.
describe('the heapUsed trough',()=>{
  it('is the lowest sample of the window and forgets samples older than it',()=>{
    const t=new HeapTrough(3);expect(t.min()).toBeUndefined();
    for(const v of [500,420,600])t.add(v);expect(t.min()).toBe(420);
    t.add(650);t.add(700);expect(t.min()).toBe(600);   // 500 and 420 have left the 3-sample window
    t.add(Number.NaN);t.add(-1);expect(t.min()).toBe(600);
  });
  it('refuses an empty window',()=>{expect(()=>new HeapTrough(0)).toThrow();});
});
