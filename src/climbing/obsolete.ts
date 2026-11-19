import {z} from 'zod';
import {ProducerGenerationSchema,RecordIdSchema} from './model.js';

/** OBSOLETE and RETIRED (user decision 2026-11-19).
 *
 * An OBSOLETE record is still shown in both apps, clearly marked, while it awaits an update from its producer. A
 * RETIRED record has left the apps (a withdrawal, an archive). Being obsolete never hides anything: the owner marks the
 * record, the apps draw it muted with a banner, and the mark clears by itself when a current delivery contributes.
 *
 * Two causes, both automatic:
 * - LEGACY_PIPELINE: every active contribution comes from the retired raw-fact pipeline and no current delivery uses the
 *   record (the owner's obsolete-records pass);
 * - PRODUCER_UPDATE: the producer announced a release that changes the climb (rocksuite.climb-obsolete.v1). The owner
 *   marks that climb's current contributions until its next delivery carries them again. */

/** Contribution keys of the retired raw-fact pipeline. `rocksuite:` keys belong to the current producer. */
export const LEGACY_CONTRIBUTION_PREFIXES=['climbing_ingest:','source_context:','source_topology:','source_access:','source_whereabouts:'] as const;
export const isLegacyContribution=(key:string)=>LEGACY_CONTRIBUTION_PREFIXES.some(prefix=>key.startsWith(prefix));
/** The source a legacy contribution came from: the key names it; older keys fall back to the record's stated source. */
export function legacySourceId(contribution:{key:string;fields:{sources:readonly {sourceId:string}[]}}):string{
  const match=/^(?:source_(?:context|topology|access|whereabouts):)?climbing_ingest:([0-9a-f-]{36}):/u.exec(contribution.key);
  return match?.[1]??contribution.fields.sources[0]?.sourceId??'unknown';
}
export const climbSourceContributionKey=(sourceId:string,recordId:string)=>`rocksuite:${sourceId}:${recordId}`;

const Instant=z.string().datetime();
/** One producer announcement on one contribution. A record keeps at most one mark per contribution key: the climbs that
 * marked it, the newest generation and reason, and the earliest time. Instants are stored in UTC. */
export const ProducerMarkSchema=z.object({key:RecordIdSchema,sourceId:z.string().uuid(),producerGeneration:ProducerGenerationSchema,
  climbIds:z.array(RecordIdSchema).min(1).max(4096),detail:z.string().min(1).max(200),since:Instant,issuedAt:Instant}).strict();
export type ProducerMark=z.infer<typeof ProducerMarkSchema>;

export const ClimbObsoleteNoticeSchema=z.object({contract:z.literal('rocksuite.climb-obsolete.v1'),schemaVersion:z.literal(1),
  sourceId:z.string().uuid(),
  climbIds:z.array(RecordIdSchema).min(1).max(1000).refine(ids=>new Set(ids).size===ids.length,'Name each climb once'),
  producerGeneration:ProducerGenerationSchema,reason:z.string().trim().min(1).max(200),
  issuedAt:z.string().datetime({offset:true})}).strict();
export type ClimbObsoleteNotice=z.infer<typeof ClimbObsoleteNoticeSchema>;
export const ClimbObsoleteReceiptSchema=z.object({contract:z.literal('rocksuite.climb-obsolete-receipt.v1'),schemaVersion:z.literal(1),
  sourceId:z.string().uuid(),producerGeneration:ProducerGenerationSchema,
  marked:z.array(z.object({climbId:RecordIdSchema,records:z.number().int().nonnegative()}).strict()).max(1000),
  replayed:z.array(RecordIdSchema).max(1000),alreadyCurrent:z.array(RecordIdSchema).max(1000),notDelivered:z.array(RecordIdSchema).max(1000),
  through:z.string().regex(/^\d+$/u)}).strict();
export type ClimbObsoleteReceipt=z.infer<typeof ClimbObsoleteReceiptSchema>;
/** A notice issued further ahead than this is refused: the clock or the producer is wrong. */
export const NOTICE_FUTURE_TOLERANCE_MS=5*60_000;
