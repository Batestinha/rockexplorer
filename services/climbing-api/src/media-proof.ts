import {randomUUID} from 'node:crypto';
import {MediaProofSchema,type MediaAttach,type MediaProof} from '../../../dist/climbing/media.js';
import {canonicalHash} from './canonical-hash.js';
import {SourceProofFailure} from './source-proof.js';

export interface MediaProofProvider{verify(input:MediaAttach):Promise<MediaProof>}
type Endpoint={origin:string;token:string};
/** A provider proves its immutable bytes and native association. The climbing
 * owner resolves that association and owns the publication visibility. */
export class HttpMediaProof implements MediaProofProvider{
  constructor(private readonly providers:Partial<Record<MediaAttach['provider'],Endpoint|undefined>>,private readonly transport:typeof fetch=fetch){
    for(const provider of Object.values(providers)){
      if(!provider)continue;
      const url=new URL(provider.origin);
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||
        provider.token.length<32||provider.token.length>4096||/[\s\x00-\x1f\x7f]/u.test(provider.token))throw Error('Invalid media proof provider');
    }
  }
  async verify(input:MediaAttach):Promise<MediaProof>{
    const provider=this.providers[input.provider];if(!provider)throw new SourceProofFailure();
    const requestId=randomUUID(),signal=AbortSignal.timeout(10000);
    try{
      const response=await this.transport(provider.origin+'/v1/providers/rockdb-explorer/climbing-media-proof',{method:'POST',redirect:'error',signal,
        headers:{authorization:'Bearer '+provider.token,'content-type':'application/json','cache-control':'no-store'},
        body:JSON.stringify({requestId,assetId:input.assetId,versionId:input.versionId})});
      if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'){
        await response.body?.cancel();throw new SourceProofFailure();
      }
      const reader=response.body?.getReader();if(!reader)throw new SourceProofFailure();
      const chunks:Uint8Array[]=[];let size=0;
      try{for(;;){const chunk=await reader.read();signal.throwIfAborted();if(chunk.done)break;
        size+=chunk.value.byteLength;if(size>1_500_000)throw new SourceProofFailure();chunks.push(chunk.value);}}
      finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      const proof=MediaProofSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))),{proofSha256,...unsigned}=proof;
      const issued=Date.parse(proof.issuedAt),expires=Date.parse(proof.expiresAt),now=Date.now();
      if(canonicalHash(unsigned)!==proofSha256||proof.requestId!==requestId||proof.media.assetId!==input.assetId||
        proof.media.provider!==input.provider||(proof.media.versionId??null)!==input.versionId||proof.media.kind!==(input.versionId?'TOPO':'PHOTO')||proof.media.status!=='READY'||
        !proof.media.sha256||!proof.media.byteSize||proof.media.byteSize>64*1024*1024||!proof.media.mimeType||
        issued>now+30000||issued<now-120000||expires<=now||expires<=issued||expires-issued>120000)throw new SourceProofFailure();
      return proof;
    }catch(error){if(error instanceof SourceProofFailure)throw error;throw new SourceProofFailure();}
  }
}
