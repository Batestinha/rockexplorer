import {z} from 'zod';
import {MediaReferenceSchema,RecordIdSchema,RevisionSchema,VisibilitySchema} from './model.js';

export const MediaAttachSchema=z.object({mutationId:z.string().uuid(),expectedRevision:RevisionSchema,
  provider:z.enum(['ROCKDEV','ROCKINGEST','CATALOG']),assetId:RecordIdSchema,versionId:RecordIdSchema.nullable(),visibility:VisibilitySchema}).strict();
export type MediaAttach=z.infer<typeof MediaAttachSchema>;
export const MediaProofRequestSchema=z.object({requestId:z.string().uuid(),assetId:RecordIdSchema,versionId:RecordIdSchema.nullable()}).strict();
export const MediaProofSchema=z.object({requestId:z.string().uuid(),placeId:RecordIdSchema,media:MediaReferenceSchema,
  issuedAt:z.string().datetime({offset:true}),expiresAt:z.string().datetime({offset:true}),proofSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict();
export type MediaProof=z.infer<typeof MediaProofSchema>;
export const ClimbingMediaDownloadSchema=z.object({provider:z.enum(['ROCKDEV','ROCKINGEST','CATALOG']),assetId:RecordIdSchema,
  versionId:RecordIdSchema.nullable(),sha256:z.string().regex(/^[a-f0-9]{64}$/u),byteSize:z.number().int().positive().max(64*1024*1024),
  mimeType:z.string().min(1).max(200)}).strict();
export type ClimbingMediaDownload=z.infer<typeof ClimbingMediaDownloadSchema>;

const Sequence=z.string().regex(/^\d{1,19}$/u);
export const MediaProviderSchema=z.enum(['ROCKDEV','ROCKINGEST','CATALOG']);
/** Specialist services own immutable bytes and drawing state. They cannot
 * assert publication visibility, climbing names, positions or development. */
export const MediaSnapshotContentSchema=z.object({provider:MediaProviderSchema,placeId:RecordIdSchema,revision:Sequence,
  assetIds:z.array(RecordIdSchema).max(4096),media:z.array(MediaReferenceSchema.omit({visibility:true})).max(4096),
}).strict().superRefine((value,ctx)=>{
  if(new Set(value.assetIds).size!==value.assetIds.length||new Set(value.media.map(m=>m.id)).size!==value.media.length||
    value.media.some(m=>m.provider!==value.provider||!value.assetIds.includes(m.id)||m.status!=='READY'||
      !m.sha256||!m.byteSize||m.byteSize>64*1024*1024||!m.mimeType))ctx.addIssue({code:'custom',message:'Invalid immutable media snapshot'});
});
export type MediaSnapshotContent=z.infer<typeof MediaSnapshotContentSchema>;
export const MediaSnapshotRequestSchema=z.object({requestId:z.string().uuid(),placeId:RecordIdSchema}).strict();
export const MediaSnapshotProofSchema=z.object({requestId:z.string().uuid(),content:MediaSnapshotContentSchema,
  issuedAt:z.string().datetime({offset:true}),expiresAt:z.string().datetime({offset:true}),proofSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict();
export type MediaSnapshotProof=z.infer<typeof MediaSnapshotProofSchema>;
export const MediaChangesSchema=z.object({through:Sequence,hasMore:z.boolean(),entries:z.array(z.object({
  sequence:Sequence,placeId:RecordIdSchema}).strict()).max(100)}).strict();
