import {describe,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {buildServer,type ServerInput} from '../src/server.js';
import {ConfigurationSchema} from '../src/configuration.js';
import {regionalRequest} from '../src/walking-region.js';
import {NavigationService} from '../src/navigation-service.js';

const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
const config=ConfigurationSchema.parse(JSON.parse(readFileSync(new URL('./configuration.json',import.meta.url),'utf8')));
describe('climbing walking-region dispatch',()=>{
  it('switches bindings and route calls together without changing the national fallback',async()=>{
    const national={releaseId:'pt',manifestSha256:'a'.repeat(64)},aragon={releaseId:'aragon',manifestSha256:'b'.repeat(64)};
    const pool={query:vi.fn(async()=>({rows:[{release_id:national.releaseId,manifest_sha256:national.manifestSha256}]}))};
    const request=vi.fn(async()=>new Response(JSON.stringify({error_code:171}),{status:400}));
    const navigation=new NavigationService('http://region.test',request);
    const token='c'.repeat(48),other='d'.repeat(48);
    const region={binding:aragon,navigation,graphSha256:'d'.repeat(64),applies:(points:unknown)=>regionalRequest(
      {type:'Polygon',coordinates:[[[-2,40],[0,40],[0,42],[-2,42],[-2,40]]]},points)};
    const server=buildServer({configuration:config,credentials:[{client:'climbing',sha256:sha(token),permissions:['read']},
      {client:'rockdb',sha256:sha(other),permissions:['read']}],pool:pool as unknown as ServerInput['pool'],
      regional:region as NonNullable<ServerInput['regional']>,archiveRoot:'.',globalMapRoot:'.',cacheRoot:'.'});
    const rpc=(op:string,args:unknown[],credential=token)=>server.inject({method:'POST',url:'/v1/rpc/network.'+op,
      headers:{authorization:'Bearer '+credential},payload:{args}});
    const sintra=[-9.4,38.8],p4=[-1.40668,40.38731],turn=[-1.404,40.3874];
    try{
      expect((await rpc('current',[])).json()).toEqual(national);
      expect((await rpc('current',[[sintra]])).json()).toEqual(national);
      expect((await rpc('current',[[p4,turn]])).json()).toEqual(aragon);
      expect((await rpc('current',[[p4,turn],'walking-v1'])).json()).toEqual({binding:aragon,graphSha256:region.graphSha256});
      expect((await rpc('current',[[p4,turn],'walking-v1'],other)).statusCode).toBe(403);
      expect((await rpc('current',[[p4,sintra]])).statusCode).toBe(422);
      expect((await rpc('routeBetween',[[p4,turn]],other)).statusCode).toBe(403);
      expect(request).not.toHaveBeenCalled();
      expect((await rpc('routeBetween',[[p4,turn]])).json()).toEqual({status:'NO_ROUTE',valhallaErrorCode:171,graphSha256:region.graphSha256});
      expect(request).toHaveBeenCalledTimes(1);
      request.mockRejectedValueOnce(Error('regional graph offline'));
      expect((await rpc('routeBetween',[[p4,turn]])).statusCode).toBe(503);
      expect(request).toHaveBeenCalledTimes(2);
      expect((await rpc('routeBetween',[[p4,sintra]])).statusCode).toBe(422);
      expect(request).toHaveBeenCalledTimes(2);
    }finally{await server.close();}
  });
});
