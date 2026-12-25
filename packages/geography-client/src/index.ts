import {createHash} from 'node:crypto';
export class GeographyProviderError extends Error{readonly statusCode:number;constructor(readonly code:string,readonly status:number){super(code);this.statusCode=status;}}
/** The provider understood the request and said no, with a reason the person can act on. */
export class GeographyRefusal extends GeographyProviderError{constructor(code:string,status:number,readonly detail:string|null,readonly body:Readonly<Record<string,unknown>>){super(code,status);}}
const REFUSALS=new Set([400,403,404,409,413,415,422]);
export class GeographyClient{
  constructor(readonly origin:string,private readonly token:string,private readonly request:typeof fetch=fetch){
    const url=new URL(origin);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Geographic provider requires a private HTTPS origin');
    if(!/^[A-Za-z0-9_-]{43,256}$/u.test(token))throw Error('Invalid geographic service credential');
  }
  async response(path:string,body?:unknown,signal?:AbortSignal,headers:Record<string,string>={},head=false){
    if(!/^\/v[12]\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/u.test(path)||path.includes('..'))throw Error('Invalid geography resource path');
    if(Object.keys(headers).some(key=>!['range','if-none-match'].includes(key.toLowerCase())))throw Error('Unsupported geography request header');
    let response:Response;try{response=await this.request(new URL(path,this.origin),{method:head?'HEAD':body===undefined?'GET':'POST',headers:{...headers,authorization:'Bearer '+this.token,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)});}catch{throw new GeographyProviderError('geography_provider_unavailable',503);}
    if(!response.ok){await response.body?.cancel();throw new GeographyProviderError('geography_provider_unavailable',[400,401,403,404,409,416,422,429].includes(response.status)?response.status:503);}return response;
  }
  async bytes(response:Response,limit=32*1024**2){
    const declared=Number(response.headers.get('content-length'));if(Number.isFinite(declared)&&declared>limit){await response.body?.cancel();throw new GeographyProviderError('geography_response_too_large',502);}
    if(!response.body)return Buffer.alloc(0);const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
    try{for(;;){const c=await reader.read();if(c.done)break;size+=c.value.byteLength;if(size>limit)throw new GeographyProviderError('geography_response_too_large',502);chunks.push(c.value);}}
    finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    const value=Buffer.concat(chunks),sha=response.headers.get('x-content-sha256');if(sha&&createHash('sha256').update(value).digest('hex')!==sha)throw new GeographyProviderError('geography_response_integrity',502);return value;
  }
  async json<T=unknown>(path:string,body?:unknown,signal?:AbortSignal,limit=32*1024**2):Promise<T>{return JSON.parse((await this.bytes(await this.response(path,body,signal),limit)).toString('utf8')) as T;}
  async rpc<T=unknown>(operation:string,args:unknown[]=[],signal?:AbortSignal):Promise<T>{return this.json<T>('/v1/rpc/'+operation,{args},signal);}
  /** Like `response`, for operations whose refusals matter: a refusal carries the provider's own code and explanation.
   * Authentication failures, rate limits and outages stay anonymous, as everywhere else. */
  private async exchange(method:'POST'|'PUT',path:string,body:string|Uint8Array,type:string,signal?:AbortSignal){
    if(!/^\/v[12]\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/u.test(path)||path.includes('..'))throw Error('Invalid geography resource path');
    let response:Response;
    try{response=await this.request(new URL(path,this.origin),{method,headers:{authorization:'Bearer '+this.token,'content-type':type},body,redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)});}
    catch{throw new GeographyProviderError('geography_provider_unavailable',503);}
    if(response.ok)return response;
    if(!REFUSALS.has(response.status)){await response.body?.cancel();throw new GeographyProviderError('geography_provider_unavailable',[401,429].includes(response.status)?response.status:503);}
    let refusal:Record<string,unknown>={};
    try{const parsed=JSON.parse((await this.bytes(response,65536)).toString('utf8')) as unknown;if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))refusal=parsed as Record<string,unknown>;}catch{/* an unreadable refusal is still a refusal */}
    const code=typeof refusal.error==='string'&&/^[a-z][a-z0-9_]{1,63}$/u.test(refusal.error)?refusal.error:'geography_provider_unavailable';
    throw new GeographyRefusal(code,response.status,typeof refusal.detail==='string'?refusal.detail.slice(0,1000):null,refusal);
  }
  async call<T=unknown>(operation:string,args:unknown[]=[],signal?:AbortSignal):Promise<T>{
    if(!/^[a-z][A-Za-z0-9.]{1,79}$/u.test(operation))throw Error('Invalid geography operation');
    return JSON.parse((await this.bytes(await this.exchange('POST','/v1/rpc/'+operation,JSON.stringify({args}),'application/json',signal))).toString('utf8')) as T;
  }
  async post<T=unknown>(path:string,body:unknown,signal?:AbortSignal):Promise<T>{return JSON.parse((await this.bytes(await this.exchange('POST',path,JSON.stringify(body),'application/json',signal))).toString('utf8')) as T;}
  async put<T=unknown>(path:string,bytes:Uint8Array,signal?:AbortSignal):Promise<T>{return JSON.parse((await this.bytes(await this.exchange('PUT',path,bytes,'application/octet-stream',signal),1024*1024)).toString('utf8')) as T;}
  async binary(operation:string,args:unknown[]=[],signal?:AbortSignal){const response=await this.response('/v1/rpc/'+operation,{args},signal);return {bytes:await this.bytes(response,16*1024**2),headers:response.headers};}
}
