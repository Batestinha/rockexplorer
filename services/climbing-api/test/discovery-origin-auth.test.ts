import {describe,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {createClimbingServer,type CoreStore} from '../src/server.js';
describe('discovery lineage capability',()=>{
 it('accepts only the specialist maintenance caller and never a viewer, app credential, or cookie',async()=>{
  const editor='a'.repeat(43),cache='b'.repeat(43),community='c'.repeat(43),hash=(value:string)=>createHash('sha256').update(value).digest('hex');
  const append=vi.fn(async()=>({placeId:'rock',revision:2,added:1}));
  const server=createClimbingServer({store:{} as CoreStore,authorization:{authorize:vi.fn()},clients:[{id:'rockdev',tokenSha256:hash(editor)}],
   maintenanceClients:[{id:'rockdev-cache',tokenSha256:hash(cache)},{id:'rockdb-community',tokenSha256:hash(community)}],discoveryOrigins:{discoveryOrigins:append}});
  try{
   for(const headers of [{authorization:'Bearer '+editor},{authorization:'Bearer '+community},{authorization:'Bearer '+cache,cookie:'session=anything'},
    {authorization:'Bearer '+cache,'x-topomare-climbing-credential':'human'}])expect((await server.inject({method:'POST',url:'/internal/v1/climbing/discovery-origins',headers,payload:{}})).statusCode).toBeGreaterThanOrEqual(400);
   expect(append).not.toHaveBeenCalled();
   expect((await server.inject({method:'POST',url:'/internal/v1/climbing/discovery-origins',headers:{authorization:'Bearer '+cache},payload:{}})).statusCode).toBe(200);
   expect(append).toHaveBeenCalledOnce();
  }finally{await server.close();}
 });
});
