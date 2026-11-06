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
