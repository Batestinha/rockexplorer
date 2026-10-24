// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
import { Sha256Schema, UuidSchema } from './common.js';
import { DiscoveryArtifactSchema } from './rockdev-discovery-learning.js';
import { RockdevGeoJsonAreaSchema } from './rockdev-map.js';
import { LnegLocalMapSchema, LnegUnitSchema } from './lneg-coverage.js';
const Bounds=z.object({west:z.number().finite().min(-180).max(180),south:z.number().finite().min(-85).max(85),
  east:z.number().finite().min(-180).max(180),north:z.number().finite().min(-85).max(85)}).strict()
  .refine(b=>b.west<b.east&&b.south<b.north,'Choose a nonempty geology extent');

export const OfflineGeologyBindingSchema=z.object({revision:z.string().regex(/^[0-9]{1,18}$/u),releaseId:UuidSchema.nullable(),
  manifestSha256:Sha256Schema.nullable(),contextSha256:Sha256Schema,contextBytes:z.number().int().positive().max(32*1024**2),
  assets:z.array(DiscoveryArtifactSchema).max(256)}).strict();

export type OfflineGeologyBinding=z.infer<typeof OfflineGeologyBindingSchema>;

export const OfflineLnegRegionSchema=z.object({schemaVersion:z.literal(2),contract:z.literal('topomare.rockdev.offline-geology.v2'),
  revision:z.string().regex(/^[0-9]{1,18}$/u),releaseId:UuidSchema,manifestSha256:Sha256Schema,
  bounds:Bounds,observedAt:z.string().datetime({offset:true}),
  features:z.array(z.object({unit:LnegUnitSchema,geometry:RockdevGeoJsonAreaSchema}).strict()).max(16000),
  maps:z.array(LnegLocalMapSchema).max(64)}).strict();

export type OfflineLnegRegion=z.infer<typeof OfflineLnegRegionSchema>;

export function offlineLnegAssets(region:OfflineLnegRegion){
  const assets=new Map<string,z.infer<typeof DiscoveryArtifactSchema>>();
  for(const map of region.maps){
    assets.set(map.georeference.report.sha256,map.georeference.report);
    for(const original of map.originals)if(['PDF','NOTES','LEGEND_IMAGE','METADATA','TERMS'].includes(original.kind))
      assets.set(original.artifact.sha256,original.artifact);
    for(const legend of map.printedLegends)assets.set(legend.sha256,legend);
  }
  return [...assets.values()].sort((a,b)=>a.sha256.localeCompare(b.sha256));
}

function ringRelation(p:[number,number],ring:number[][]){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[j]!,b=ring[i]!,cross=(p[0]-a[0]!)*(b[1]!-a[1]!)-(p[1]-a[1]!)*(b[0]!-a[0]!);
    if(Math.abs(cross)<1e-12&&p[0]>=Math.min(a[0]!,b[0]!)&&p[0]<=Math.max(a[0]!,b[0]!)&&p[1]>=Math.min(a[1]!,b[1]!)&&p[1]<=Math.max(a[1]!,b[1]!))return 0;
    if((a[1]!>p[1])!==(b[1]!>p[1])&&p[0]<(b[0]!-a[0]!)*(p[1]-a[1]!)/(b[1]!-a[1]!)+a[0]!)inside=!inside;
  }return inside?1:-1;
}

export function geologyContains(p:[number,number],geometry:z.infer<typeof RockdevGeoJsonAreaSchema>){
  return (geometry.type==='Polygon'?[geometry.coordinates]:geometry.coordinates).some(r=>ringRelation(p,r[0]!)>=0&&r.slice(1).every(h=>ringRelation(p,h)<=0));
}
