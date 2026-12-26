import {describe,expect,it} from 'vitest';
import {GeographyClient,GeographyProviderError,GeographyRefusal} from '../src/index.js';

const token='t'.repeat(48);
const client=(answer:(url:URL,init:RequestInit)=>Response)=>{
  const seen:{url:URL;init:RequestInit}[]=[];
  return {seen,client:new GeographyClient('https://geography.internal',token,(async(url:URL,init:RequestInit)=>{seen.push({url,init});return answer(url,init);}) as unknown as typeof fetch)};
};
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});

describe('geography client',()=>{
  it('keeps a refusal and its explanation for operations that ask for them',async()=>{
    const {client:geography,seen}=client(()=>json(409,{error:'registration_changed',detail:'Someone else changed this registration.',revision:4}));
    const refusal=await geography.call('catalogue.registration.declare',['id',1]).catch(error=>error);
    expect(refusal).toBeInstanceOf(GeographyRefusal);expect(refusal).toMatchObject({code:'registration_changed',statusCode:409,detail:'Someone else changed this registration.',body:{revision:4}});
    expect(seen[0]!.url.href).toBe('https://geography.internal/v1/rpc/catalogue.registration.declare');expect(JSON.parse(seen[0]!.init.body as string)).toEqual({args:['id',1]});
    // The older call stays anonymous, so existing callers see what they always saw.
    const plain=await geography.rpc('catalogue.registration.declare',['id',1]).catch(error=>error);
    expect(plain).not.toBeInstanceOf(GeographyRefusal);expect(plain).toMatchObject({code:'geography_provider_unavailable',statusCode:409});
  });
  it('never passes on an authentication failure, an outage or a malformed refusal as the provider wrote it',async()=>{
    for(const [status,expected] of [[401,401],[429,429],[500,503],[502,503]] as const){
      const error=await client(()=>json(status,{error:'secret_detail',detail:'internal'})).client.call('catalogue.regions').catch(error=>error);
      expect(error).toBeInstanceOf(GeographyProviderError);expect(error).not.toBeInstanceOf(GeographyRefusal);expect(error).toMatchObject({code:'geography_provider_unavailable',statusCode:expected});
    }
    expect(await client(()=>new Response('<html>',{status:422})).client.call('catalogue.regions').catch(error=>error)).toMatchObject({code:'geography_provider_unavailable',statusCode:422,detail:null});
    expect(await client(()=>json(422,{error:'Not A Code',detail:7})).client.call('catalogue.regions').catch(error=>error)).toMatchObject({code:'geography_provider_unavailable',detail:null});
    expect(await client(()=>{throw Error('socket');}).client.call('catalogue.regions').catch(error=>error)).toMatchObject({code:'geography_provider_unavailable',statusCode:503});
  });
  it('sends upload parts as bytes and refuses paths that leave the service',async()=>{
    const {client:geography,seen}=client(()=>json(200,{complete:false,byteSize:3}));
    expect(await geography.put('/v1/catalogue/uploads/5b0e1f0a-3c1d-4a56-9d6c-0d2a5c1f9e10/tile%20one.las?actor=7b0e1f0a-3c1d-4a56-9d6c-0d2a5c1f9e10&offset=0&final=0',new Uint8Array([1,2,3]))).toEqual({complete:false,byteSize:3});
    expect(seen[0]!.init).toMatchObject({method:'PUT',headers:{'content-type':'application/octet-stream',authorization:'Bearer '+token}});
    await expect(geography.put('/v1/catalogue/../secrets',new Uint8Array())).rejects.toThrow('Invalid geography resource path');
    await expect(geography.put('https://elsewhere.example/v1/x',new Uint8Array())).rejects.toThrow('Invalid geography resource path');
    await expect(geography.call('catalogue/../../x')).rejects.toThrow('Invalid geography operation');
    const out=await client(()=>json(409,{error:'upload_out_of_order',detail:'Resume from the bytes already held.',held:1024})).client.put('/v1/catalogue/uploads/a/b?offset=5',new Uint8Array(1)).catch(error=>error);
    expect(out).toMatchObject({code:'upload_out_of_order',body:{held:1024}});
  });
});
