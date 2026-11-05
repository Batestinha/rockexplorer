import {describe,it,expect,vi} from 'vitest';
import {ClimbingClient} from '../src/climbing/client.js';

describe('shared climbing transport',()=>{
  it('forwards the exact original credential over the private service boundary',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({records:[],next:null}),{headers:{'content-type':'application/json'}}));
    const credential=Buffer.from(JSON.stringify({kind:'BROWSER_SESSION',cookie:'session=original',host:'rockdev.test',csrf:'original-csrf'})).toString('base64url');
    await new ClimbingClient('https://climbing.internal','a'.repeat(43),transport).page(credential,{after:'legacy:an/alias',limit:20});
    const [url,options]=transport.mock.calls[0]!;
    expect(String(url)).toContain('after=legacy%3Aan%2Falias');
    expect(options).toMatchObject({redirect:'error',cache:'no-store',headers:{authorization:'Bearer '+'a'.repeat(43),
      'x-topomare-climbing-credential':credential}});
    expect(options?.headers).not.toHaveProperty('cookie');
  });
  it('fails closed without falling back to application-owned data or exposing a private error',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(new Response('private database details',{status:500}));
    await expect(new ClimbingClient('https://climbing.internal','a'.repeat(43),transport).record('encoded','old-id'))
      .rejects.toMatchObject({status:503,code:'climbing_unavailable',message:'climbing_unavailable'});
    expect(transport).toHaveBeenCalledTimes(1);
    expect(()=>new ClimbingClient('http://climbing.internal','a'.repeat(43),transport)).toThrow();
  });
  it('rejects a malformed successful response and keeps a revision conflict explicit',async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{}',{headers:{'content-type':'application/json'}}))
      .mockResolvedValueOnce(new Response('{}',{status:409}));
    const client=new ClimbingClient('https://climbing.internal','a'.repeat(43),transport);
    await expect(client.page('encoded')).rejects.toMatchObject({status:503});
    await expect(client.edit('encoded','id',{mutationId:'00000000-0000-4000-8000-000000000001',expectedRevision:1,patch:{name:'New name'},reset:[]}))
      .rejects.toMatchObject({status:409,code:'climbing_conflict'});
  });
});
