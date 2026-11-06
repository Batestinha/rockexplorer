import {randomUUID} from 'node:crypto';
import {describe,it,expect,vi} from 'vitest';
import {HttpMediaProof} from '../src/media-proof.js';
import {canonicalHash} from '../src/canonical-hash.js';
import type {MediaProof} from '../../../src/climbing/media.js';

const input={mutationId:randomUUID(),expectedRevision:1,provider:'ROCKDEV' as const,assetId:randomUUID(),versionId:null,visibility:'MEMBERS' as const};
function fixture(change:(proof:Omit<MediaProof,'proofSha256'>)=>void=()=>{}){
  const transport=vi.fn(async(_url:unknown,init:RequestInit)=>{
    const request=JSON.parse(String(init.body)),now=Date.now();
    const proof:Omit<MediaProof,'proofSha256'>={requestId:request.requestId,placeId:'native-place',
      media:{id:input.assetId,assetId:input.assetId,kind:'PHOTO',provider:'ROCKDEV',revision:1,versionId:null,
        status:'READY',sha256:'a'.repeat(64),byteSize:123,mimeType:'image/jpeg',problemIds:[]},
      issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString()};change(proof);
    return new Response(JSON.stringify({...proof,proofSha256:canonicalHash(proof)}),{headers:{'content-type':'application/json'}});
  });
  return {transport,provider:new HttpMediaProof({ROCKDEV:{origin:'https://synthetic.invalid',token:'x'.repeat(43)}},transport as typeof fetch)};
}
describe('immutable media provider proof',()=>{
  it('binds an exact asset revision, native place and current authenticated request',async()=>{
    const f=fixture();expect(await f.provider.verify(input)).toMatchObject({placeId:'native-place',media:{assetId:input.assetId,status:'READY'}});
    expect(f.transport).toHaveBeenCalledWith('https://synthetic.invalid/v1/providers/rockdb-explorer/climbing-media-proof',expect.objectContaining({redirect:'error',method:'POST'}));
  });
  it.each([
    (p:Omit<MediaProof,'proofSha256'>)=>{p.media.assetId=randomUUID();},
    (p:Omit<MediaProof,'proofSha256'>)=>{p.media.provider='ROCKINGEST';},
    (p:Omit<MediaProof,'proofSha256'>)=>{p.media.kind='TOPO';},
    (p:Omit<MediaProof,'proofSha256'>)=>{p.media.status='PENDING';},
    (p:Omit<MediaProof,'proofSha256'>)=>{p.expiresAt=new Date(Date.now()-1).toISOString();},
    (p:Omit<MediaProof,'proofSha256'>)=>{p.requestId=randomUUID();},
  ])('rejects changed, unavailable or stale proof %s',async change=>{
    await expect(fixture(change).provider.verify(input)).rejects.toMatchObject({status:503});
  });
});
