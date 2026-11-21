import type {Pool} from 'pg';

/** One catalog item the owner holds as provider media on a record (its own snapshot of the catalog, media-sync). */
export type HeldMedia={id:string;assetId:string;sha256:string;byteSize:number;mimeType:string;status:string};
/** The CATALOG provider media each of these records holds, by record id (2.8.8a). */
export type HeldProviderMedia=(recordIds:readonly string[])=>Promise<ReadonlyMap<string,readonly HeldMedia[]>>;
type Delivered={id:string;assetId:string;sha256?:string|null|undefined;byteSize?:number|null|undefined;mimeType?:string|null|undefined};

const text=(value:unknown):value is string=>typeof value==='string'&&value.length>0;
/** The CATALOG items of a record's providerMedia snapshots that the snapshot itself manages (listed in its assetIds). */
export function heldCatalogMedia(snapshots:unknown):HeldMedia[]{
  if(!Array.isArray(snapshots))return [];
  return snapshots.flatMap(snapshot=>{
    if(!snapshot||typeof snapshot!=='object')return [];
    const {provider,assetIds,media}=snapshot as {provider?:unknown;assetIds?:unknown;media?:unknown};
    if(provider!=='CATALOG'||!Array.isArray(assetIds)||!Array.isArray(media))return [];
    return media.flatMap(item=>{
      if(!item||typeof item!=='object')return [];
      const m=item as Record<string,unknown>;
      if(!text(m.id)||!text(m.assetId)||!assetIds.includes(m.assetId)||!text(m.sha256)||typeof m.byteSize!=='number'||!text(m.mimeType)||!text(m.status))return [];
      return [{id:m.id,assetId:m.assetId,sha256:m.sha256,byteSize:m.byteSize,mimeType:m.mimeType,status:m.status}];
    });
  });
}
/** True when a delivered CATALOG item is exactly the provider's own object the owner holds, READY, on that same record:
 * the same id (= its assetId), bytes, size and type. Any difference, or another record, still needs a climb-asset receipt. */
export function ownerHoldsProviderMedia(held:readonly HeldMedia[]|undefined,media:Delivered){
  return media.id===media.assetId&&text(media.sha256)&&typeof media.byteSize==='number'&&text(media.mimeType)&&Boolean(held?.some(h=>h.status==='READY'&&h.id===media.id&&h.assetId===media.assetId&&
    h.sha256===media.sha256&&h.byteSize===media.byteSize&&h.mimeType===media.mimeType));
}
/** Reads the records' providerMedia from the owner's own records (read-only, outside the write lock like every proof). */
export function heldProviderMedia(pool:Pick<Pool,'query'>):HeldProviderMedia{
  return async recordIds=>{
    const ids=[...new Set(recordIds)],held=new Map<string,HeldMedia[]>();
    if(!ids.length)return held;
    const rows=(await pool.query<{id:string;snapshots:unknown}>(
      "SELECT id,state->'providerMedia' snapshots FROM climbing.records WHERE id=ANY($1::text[]) AND state ? 'providerMedia'",[ids])).rows;
    for(const row of rows){const media=heldCatalogMedia(row.snapshots);if(media.length)held.set(row.id,media);}
    return held;
  };
}
