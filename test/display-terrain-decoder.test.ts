import {describe,it,expect,vi} from 'vitest';
import {DisplayTerrainDecoder,TERRAIN_DECODE_QUEUE_LIMIT} from '../src/map/display-terrain-decoder.js';

function fixture(){
  const worker={onmessage:undefined as undefined|((e:{data:unknown})=>void),postMessage:vi.fn(),terminate:vi.fn()};
  const decoder=new DisplayTerrainDecoder(()=>worker as unknown as Worker);
  const finish=(id:number)=>{const image={close:vi.fn()};worker.onmessage?.({data:{id,image}});return image;};
  return {decoder,worker,finish};
}
describe('bounded display terrain worker ownership',()=>{
  it('decodes sequentially without transferring the archive buffer and closes late cancelled bitmaps',async()=>{
    const {decoder,worker,finish}=fixture(),input=new Uint8Array([1,2,3]),cancel=new AbortController();
    const first=decoder.decode(input,cancel.signal),rejected=expect(first).rejects.toMatchObject({name:'AbortError'});
    const next=decoder.decode(input);expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.postMessage.mock.calls[0]![0].bytes).not.toBe(input.buffer);
    cancel.abort();await rejected;const late=finish(1);expect(late.close).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledTimes(2);const image=finish(2);expect(await next).toBe(image);
    expect(input).toEqual(new Uint8Array([1,2,3]));decoder.dispose();expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('bounds its inbox and removes queued work on cancellation and disposal',async()=>{
    const {decoder,worker}=fixture(),pending:Promise<unknown>[]=[];
    pending.push(decoder.decode(new Uint8Array()).catch(e=>e));
    const cancel=new AbortController();
    for(let n=0;n<TERRAIN_DECODE_QUEUE_LIMIT;n++)pending.push(decoder.decode(new Uint8Array(),cancel.signal).catch(e=>e));
    await expect(decoder.decode(new Uint8Array())).rejects.toThrow('admission');
    cancel.abort();pending.push(decoder.decode(new Uint8Array()).catch(e=>e));
    expect(worker.postMessage).toHaveBeenCalledTimes(1);decoder.dispose();decoder.dispose();
    expect((await Promise.all(pending)).every(e=>(e as Error).name==='AbortError')).toBe(true);
    expect(worker.terminate).toHaveBeenCalledOnce();await expect(decoder.decode(new Uint8Array())).rejects.toMatchObject({name:'AbortError'});
  });
});
