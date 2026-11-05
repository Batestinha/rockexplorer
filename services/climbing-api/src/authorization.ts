import {createHash,randomUUID} from 'node:crypto';
import {CLIMBING_AUTHORIZATION_CONTRACT,CLIMBING_AUTHORIZATION_PATH,ClimbingAuthorizationRequestSchema,
  ClimbingAuthorizationResponseSchema,climbingDecisionBody,type ClimbingAuthorizationRequest,
  type ClimbingAuthorizationResponse} from '@topomare/climbing-authorization';

export class AuthorizationFailure extends Error{
  constructor(readonly status:401|403|503){super('Climbing authorization unavailable or denied');}
}
export type Authorized=Extract<ClimbingAuthorizationResponse,{allowed:true}>;
export type AuthorizationInput=Omit<ClimbingAuthorizationRequest,'contract'|'requestId'>;
export interface AuthorizationProvider{authorize(input:AuthorizationInput):Promise<Authorized>}

/** The core verifies a fresh decision bound to the human credential, application,
 * operation and command bytes. A caller cannot supply its own actor or scope. */
export class PlatformAuthorization implements AuthorizationProvider{
  private readonly url:string;
  constructor(origin:string,private readonly token:string,private readonly fetcher:typeof fetch=fetch,
    private readonly now:()=>number=Date.now){
    const url=new URL(origin);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/')
      throw Error('Invalid Platform origin');
    if(!/^[A-Za-z0-9_-]{43}$/u.test(token))throw Error('Invalid Platform service credential');
    this.url=url.origin+CLIMBING_AUTHORIZATION_PATH;
  }
  async authorize(input:AuthorizationInput):Promise<Authorized>{
    const request=ClimbingAuthorizationRequestSchema.parse({...input,contract:CLIMBING_AUTHORIZATION_CONTRACT,requestId:randomUUID()});
    let parsed:ClimbingAuthorizationResponse;
    const signal=AbortSignal.timeout(5000);
    try{
      const response=await this.fetcher(this.url,{method:'POST',redirect:'error',signal,
        headers:{authorization:'Bearer '+this.token,'content-type':'application/json'},body:JSON.stringify(request)});
      if(!response.ok||response.headers.get('content-type')?.split(';')[0]!=='application/json'){
        void response.body?.cancel();throw Error('Provider response unavailable');
      }
      const reader=response.body?.getReader();if(!reader)throw Error('Empty provider response');
      const chunks:Uint8Array[]=[];let length=0;
      try{while(true){const chunk=await reader.read();signal.throwIfAborted();if(chunk.done)break;
        length+=chunk.value.byteLength;if(length>65536)throw Error('Provider response too large');chunks.push(chunk.value);}}
      finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
      parsed=ClimbingAuthorizationResponseSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      const issued=Date.parse(parsed.evidence.issuedAt),expires=Date.parse(parsed.evidence.expiresAt),now=this.now();
      if(parsed.requestId!==request.requestId||issued>now+30000||issued<now-300000||expires<=now||expires<=issued||expires-issued>300000||
        parsed.evidence.decisionSha256!==createHash('sha256').update(climbingDecisionBody(request,parsed)).digest('hex'))
        throw Error('Provider response is stale or not request-bound');
      if(parsed.allowed&&input.application==='catalog'&&parsed.visibilities.includes('PRIVATE'))throw Error('Invalid viewer scope');
    }catch{throw new AuthorizationFailure(503);}
    if(!parsed.allowed)throw new AuthorizationFailure(parsed.reason==='UNAUTHENTICATED'?401:403);
    return parsed;
  }
}
