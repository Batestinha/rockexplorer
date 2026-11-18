import {z} from 'zod';
export const DELIVERY_PAGE_BYTES=256*1024;
const digest=z.string().regex(/^[a-f0-9]{64}$/u);
const binding={idempotencyKey:z.string().uuid(),payloadSha256:digest,wireSha256:digest,
  pageCount:z.number().int().min(1).max(256)};
export const DeliveryPageSchema=z.object({contract:z.literal('rocksuite.delivery-page.v1'),...binding,index:z.number().int().nonnegative(),
  sha256:digest,data:z.string().min(4).max(4*Math.ceil(DELIVERY_PAGE_BYTES/3)).regex(/^[a-zA-Z0-9+/]+={0,2}$/u)}).strict().refine(p=>p.index<p.pageCount);
export const DeliveryCommitSchema=z.object({contract:z.literal('rocksuite.delivery-commit.v1'),...binding}).strict();
