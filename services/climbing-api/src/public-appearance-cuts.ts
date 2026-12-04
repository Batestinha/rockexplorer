import {z} from 'zod';
import type {ClimbingExplorerItem} from '../../../dist/climbing/explorer.js';
import {mediaViews} from '../../../dist/climbing/media-views.js';
import {RecordIdSchema} from '../../../dist/climbing/model.js';

const Uuid=z.string().uuid();
const Sha=z.string().regex(/^[0-9a-f]{64}$/u);
const Target=z.object({
  climbId:RecordIdSchema,subjectId:RecordIdSchema,receiptId:Uuid,idempotencyKey:Uuid,revisionId:Uuid,
  revision:z.number().int().positive().safe(),payloadSha256:Sha,
  originalAssetId:RecordIdSchema,originalSha256:Sha,cleanedAssetId:RecordIdSchema,backgroundSha256:Sha,
  preparationId:RecordIdSchema,
}).strict();

export const PublicAppearanceRequest=z.object({
  schemaVersion:z.literal(1),sourceDocumentId:Uuid,sourceSha256:Sha,targets:z.array(Target).min(1).max(24),
}).strict().refine(value=>new Set(value.targets.map(t=>JSON.stringify([t.climbId,t.backgroundSha256]))).size===value.targets.length,
  'Each climb and background can be requested once');

export type AppearanceRequest=z.infer<typeof PublicAppearanceRequest>;
type AppearanceTarget=z.infer<typeof Target>;
type PublicMedia=ClimbingExplorerItem['media'][number];

export class PublicAppearanceChanged extends Error {}

function nativeCut(media:PublicMedia,target:AppearanceTarget){
  const p=media.publication;
  const route=p?.routes.find(route=>route.climbId===target.climbId);
  if(media.kind!=='TOPO'||media.provider!=='ROCKDEV'||media.status!=='READY'||media.mimeType!=='image/png'||
    !p||!route||!media.assetId||!media.revisionId||!media.sha256||!media.byteSize||
    media.revisionId!==p.revisionId||media.sha256!==p.imageSha256||
    p.photoSha256!==target.backgroundSha256||p.originalSha256!==target.originalSha256||
    p.preparationEvidenceId!==target.preparationId)return;
  return {mediaId:media.id,assetId:media.assetId,revisionId:media.revisionId,pngSha256:media.sha256,
    byteSize:media.byteSize,route};
}

/** The item already went through the owner's visibility, completeness and record projection. */
export function publicAppearanceCard(item:ClimbingExplorerItem|null,sourceId:string,sourceDocumentId:string,target:AppearanceTarget){
  if(!item||item.id!==target.climbId||item.lifecycle==='ARCHIVED'||!['ROUTE','PROBLEM'].includes(item.kind))
    return {status:'public_record_unavailable'} as const;
  const [group,...duplicates]=mediaViews(item.media).filter(view=>view.key===target.originalSha256);
  if(!group?.processed||duplicates.length)return {status:'public_card_unavailable'} as const;
  const original=group.members.some(m=>m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&
    m.assetId===target.originalAssetId&&m.sha256===target.originalSha256&&m.imageView?.role==='ORIGINAL');
  const cleaned=group.members.some(m=>m.kind==='PHOTO'&&m.provider==='CATALOG'&&m.status==='READY'&&
    m.assetId===target.cleanedAssetId&&m.sha256===target.backgroundSha256&&m.imageView?.role==='CLEANED'&&
    m.preparation?.verificationId===target.preparationId&&m.preparation.sourceId===sourceId&&
    m.preparation.sourceDocumentId===sourceDocumentId&&m.preparation.originalSha256===target.originalSha256&&
    m.preparation.outputSha256===target.backgroundSha256);
  const cut=nativeCut(group.processed,target);
  if(!original||!cleaned||!cut)return {status:'public_card_binding_mismatch'} as const;

  // If two enabled native cuts cover the exact same card, a presentation sort
  // order cannot prove which immutable recording the source comparison authorizes.
  // The chosen card already contains the public union of expected annotations.
  const expected=group.processed.publication!.expectedClimbIds;
  const alternatives=new Map<string,typeof cut>();
  for(const media of group.members){
    if(!expected.every(id=>media.publication?.expectedClimbIds.includes(id)))continue;
    const candidate=nativeCut(media,target);
    if(candidate)alternatives.set(JSON.stringify([candidate.mediaId,candidate.assetId,candidate.revisionId,candidate.pngSha256]),candidate);
  }
  if(alternatives.size>1)return {status:'public_card_ambiguous',count:alternatives.size,
    cuts:[...alternatives.values()].slice(0,8).map(({mediaId,assetId,revisionId,pngSha256})=>({mediaId,assetId,revisionId,pngSha256}))} as const;
  return {status:'ready',cut} as const;
}
