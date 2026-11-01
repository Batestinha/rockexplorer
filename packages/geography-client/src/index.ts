import {createHash} from 'node:crypto';
export class GeographyProviderError extends Error{readonly statusCode:number;constructor(readonly code:string,readonly status:number){super(code);this.statusCode=status;}}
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
  async binary(operation:string,args:unknown[]=[],signal?:AbortSignal){const response=await this.response('/v1/rpc/'+operation,{args},signal);return {bytes:await this.bytes(response,16*1024**2),headers:response.headers};}
}
