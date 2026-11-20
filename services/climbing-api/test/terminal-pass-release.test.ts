import {describe,it,expect,vi} from 'vitest';
import {runApproachTerminalPass} from '../src/approach-terminal-schedule.js';

// 11-20 memory gate: after one terminal pass the owner held ~400 MiB of parsed shards and prepared graphs. Every pass now
// releases the network client's caches when it ends, whether it wrote, found nothing, or failed.
const pool={query:vi.fn(async()=>({rows:[]}))};
const plan={changed:new Map(),created:new Set(),entries:[],parkings:[],deferred:[]};
describe('a terminal pass releases the network caches it filled',()=>{
  it('after a pass that completes',async()=>{
    const router={releaseCaches:vi.fn()},store={approachTerminals:vi.fn(async()=>({plan,through:'5',mutationId:null,stale:false}))};
    await runApproachTerminalPass(pool as never,store as never,router as never);
    expect(router.releaseCaches).toHaveBeenCalledTimes(1);
  });
  it('after a pass that fails, and the failure still surfaces',async()=>{
    const router={releaseCaches:vi.fn()},store={approachTerminals:vi.fn(async()=>{throw Error('database unavailable');})};
    await expect(runApproachTerminalPass(pool as never,store as never,router as never)).rejects.toThrow('database unavailable');
    expect(router.releaseCaches).toHaveBeenCalledTimes(1);
  });
});
