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
