import {createHash,timingSafeEqual} from 'node:crypto';
import type {FastifyRequest} from 'fastify';
import {z} from 'zod';
export const ProviderCredentialsSchema=z.array(z.object({client:z.enum(['rockdev','rockdb','publisher','climbing']),sha256:z.string().regex(/^[a-f0-9]{64}$/u),
  permissions:z.array(z.enum(['read','appearance.write','publication.write','datasets.manage'])).min(1).max(4)}).strict()).min(2).max(8).superRefine((entries,context)=>{
  if(new Set(entries.map(e=>e.sha256)).size!==entries.length)context.addIssue({code:'custom',message:'Provider capabilities must be distinct'});
  // The climbing owner reads the pinned approach network to route imported approaches; it never writes here.
  const allowed={rockdb:['read'],rockdev:['read','appearance.write','datasets.manage'],publisher:['publication.write'],climbing:['read']};
  for(const [index,entry] of entries.entries())if(new Set(entry.permissions).size!==entry.permissions.length||entry.permissions.some(p=>!allowed[entry.client].includes(p)))context.addIssue({code:'custom',path:[index,'permissions'],message:'Capability exceeds its principal scope'});
});
export type ProviderCredentials=z.infer<typeof ProviderCredentialsSchema>;
export function providerAuthorization(credentials:ProviderCredentials){
  const parsed=ProviderCredentialsSchema.parse(credentials);
  return async(request:FastifyRequest,permission:'read'|'appearance.write'|'publication.write'|'datasets.manage'='read')=>{
    const auth=request.headers.authorization??'';
    if(request.headers.cookie||!/^Bearer [A-Za-z0-9_-]{43,256}$/u.test(auth))throw Object.assign(Error('provider_authentication_required'),{statusCode:401});
    const digest=createHash('sha256').update(auth.slice(7)).digest();
    const principal=parsed.find(c=>timingSafeEqual(digest,Buffer.from(c.sha256,'hex')));
    if(!principal)throw Object.assign(Error('provider_authentication_required'),{statusCode:401});
    if(!principal.permissions.includes(permission))throw Object.assign(Error('provider_permission_denied'),{statusCode:403});
    return principal.client;
  };
}
