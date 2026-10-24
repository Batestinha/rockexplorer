import {z} from 'zod';
const Hash=z.string().regex(/^[a-f0-9]{64}$/u),Name=z.string().regex(/^[a-z][a-z0-9_]{0,80}$/u);
export const PublicationFileSchema=z.object({file:z.string().regex(/^[a-f0-9]{64}\.part$/u),sha256:Hash,byteSize:z.number().int().positive().max(64*1024**2)}).strict();
export const GeographicPublicationSchema=z.object({schemaVersion:z.literal(1),contract:z.literal('topomare.geography-publication.v1'),id:z.string().uuid(),producer:z.literal('rockdev'),createdAt:z.string().datetime(),
  tables:z.array(z.object({table:Name,columns:z.array(Name).min(1).max(100),rows:z.number().int().nonnegative().safe(),files:z.array(PublicationFileSchema).max(100000)}).strict()).max(50),
  artifacts:z.array(z.object({kind:z.enum(['ARCHIVE','GLOBAL_ARCHIVE','ARTIFACT','NAVIGATION']),key:z.string().regex(/^(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._/-]{1,300}$/u),sha256:Hash,byteSize:z.number().int().positive().safe()}).strict()).max(200000),
  configuration:z.unknown(),
}).strict().superRefine((p,c)=>{if(new Set(p.tables.map(t=>t.table)).size!==p.tables.length)c.addIssue({code:'custom',message:'Duplicate publication table'});for(const t of p.tables)if(new Set(t.columns).size!==t.columns.length)c.addIssue({code:'custom',message:'Duplicate publication columns'});});
export type GeographicPublication=z.infer<typeof GeographicPublicationSchema>;
