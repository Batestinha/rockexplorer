// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { IsoDateTimeSchema, Sha256Schema } from './common.js';
const CredentialFreeHttpsUrlSchema=z.string().url().refine(value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash;}catch{return false;}},'Credential-free HTTPS URL required');

export const AUTHORITY_ROUTE_CONTRACT='topomare.rockdev.authority-routes.v1';

export const AuthorityRouteSnapshotSchema=z.object({contract:z.literal(AUTHORITY_ROUTE_CONTRACT),
  authority:z.string().min(1).max(200),sourceKey:z.enum(['icnf','mirandela','cantanhede']),
  evidenceUrl:CredentialFreeHttpsUrlSchema,checkedAt:IsoDateTimeSchema,publishedAt:IsoDateTimeSchema.nullable(),
  featureCount:z.number().int().positive().max(5000),snapshotSha256:Sha256Schema,
  reuseTerms:z.string().max(2000),evidence:z.object({url:CredentialFreeHttpsUrlSchema,sha256:Sha256Schema,byteSize:z.number().int().positive().max(256*1024**2)}).strict(),
}).strict();
