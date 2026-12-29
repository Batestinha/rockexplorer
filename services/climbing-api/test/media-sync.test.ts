import {describe,it,expect,vi} from 'vitest';
import {HttpMediaSnapshots} from '../src/media-sync.js';
import {canonicalHash} from '../src/canonical-hash.js';
import type {MediaSnapshotProof} from '../../../src/climbing/media.js';

function fixture(change:(proof:Omit<MediaSnapshotProof,'proofSha256'>)=>void=()=>{}){
  const transport=vi.fn<typeof fetch>(async(_url,init)=>{
    const request=JSON.parse(String(init?.body)),now=Date.now();
    const proof:Omit<MediaSnapshotProof,'proofSha256'>={requestId:request.requestId,content:{provider:'ROCKDEV',placeId:request.placeId,
      revision:'42',assetIds:[],media:[]},issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};
    change(proof);return Response.json({...proof,proofSha256:canonicalHash(proof)});
  });
  return {transport,client:new HttpMediaSnapshots({ROCKDEV:{origin:'https://provider.invalid',token:'x'.repeat(43)}},transport)};
}
describe('private media snapshot proofs',()=>{
  it('binds provider, native association, request and expiry without human actor assertions',async()=>{
    const f=fixture();expect((await f.client.snapshot('ROCKDEV','native-place')).content).toMatchObject({provider:'ROCKDEV',placeId:'native-place',revision:'42'});
    expect(f.transport.mock.calls[0]![1]).toMatchObject({redirect:'error'});
  });
  it.each([
    (p:Omit<MediaSnapshotProof,'proofSha256'>)=>{p.content.provider='CATALOG';},
    (p:Omit<MediaSnapshotProof,'proofSha256'>)=>{p.content.placeId='another-place';},
    (p:Omit<MediaSnapshotProof,'proofSha256'>)=>{p.requestId='11111111-1111-4111-8111-111111111111';},
    (p:Omit<MediaSnapshotProof,'proofSha256'>)=>{p.expiresAt=new Date(Date.now()-1).toISOString();},
  ])('rejects a changed or stale binding %s',async change=>{
    await expect(fixture(change).client.snapshot('ROCKDEV','native-place')).rejects.toMatchObject({status:503});
  });
  it('rejects a feed that skips, regresses or reorders its claimed cursor',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(Response.json({through:'5',hasMore:false,entries:[{sequence:'6',placeId:'native'}]}));
    const client=new HttpMediaSnapshots({ROCKDEV:{origin:'https://provider.invalid',token:'x'.repeat(43)}},transport);
    await expect(client.changes('ROCKDEV','4')).rejects.toMatchObject({status:503});
  });
});

describe('media providers fail on their own',()=>{
  it('keeps reading a working provider while one configured before its endpoints are live keeps failing',async()=>{
    const {MediaSynchronization}=await import('../src/media-sync.js');
    let now=0;const reads:string[]=[];
    const client={query:vi.fn(async(sql:string)=>({rows:[{locked:true,through:'0'}],rowCount:1})),release:vi.fn()};
    const pool={connect:async()=>client} as never;
    const provider={providers:()=>['ROCKDEV','CATALOG'],
      changes:vi.fn(async(name:string)=>{reads.push(name);if(name==='CATALOG')throw Error('not live yet');return {through:'0',hasMore:false,entries:[]};}),
      snapshot:vi.fn()} as never;
    const sync=new MediaSynchronization(pool,{syncProviderMedia:vi.fn()} as never,provider,()=>now);
    const error=vi.spyOn(console,'error').mockImplementation(()=>undefined);
    await expect(sync.poll()).resolves.toBe(false);
    now=1000;await sync.poll();
    // CATALOG waits its own 5 s; ROCKDEV is read on every pass.
    expect(reads).toEqual(['ROCKDEV','CATALOG','ROCKDEV']);
    now=6000;await sync.poll();expect(reads.slice(3)).toEqual(['ROCKDEV','CATALOG']);
    expect(error).toHaveBeenCalled();error.mockRestore();
  });
});

it('batches original asset queries and requires exact request and photo identities',async()=>{
  const id='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',sha256='a'.repeat(64)
  for(const variant of ['ok','other','repeat','request']){
    const transport=vi.fn<typeof fetch>(async(_url,init)=>{
      const request=JSON.parse(String(init?.body))
      expect(request.ids).toEqual([id])
      const row={id:variant==='other'?other:id,sha256}
      return Response.json({requestId:variant==='request'?other:request.requestId,photos:variant==='repeat'?[row,row]:[row]})
    })
    const http=new HttpMediaSnapshots({ROCKDEV:{origin:'https://provider.invalid',token:'x'.repeat(43)}},transport)
    const result=http.originalPhotos([id,id,'not-a-native-id'])
    if(variant==='ok')expect(await result).toEqual(new Map([[id,sha256]]))
    else await expect(result).rejects.toThrow()
  }
})
