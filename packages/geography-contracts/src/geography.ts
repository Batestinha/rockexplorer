// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from 'zod';
const Id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/u);

export const GeographyPointSchema=z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)]);

const Ring=z.array(GeographyPointSchema).min(4).max(50000).refine(r=>r[0]![0]===r.at(-1)![0]&&r[0]![1]===r.at(-1)![1],'Unclosed geographic ring');

export const GeographyAreaSchema=z.object({type:z.literal('MultiPolygon'),coordinates:z.array(z.array(Ring).min(1).max(1000)).min(1).max(1000)}).strict();

export const GeographyScopeSchema=z.union([z.literal('WORLD'),GeographyAreaSchema]);

export type GeographyScope=z.infer<typeof GeographyScopeSchema>;

export const GeographyCameraSchema=z.object({center:GeographyPointSchema,zoom:z.number().min(0).max(22),bearing:z.number().default(0),pitch:z.literal(0).default(0)}).strict();

export const GeographyProfileSchema=z.object({
  schemaVersion:z.literal(1),id:Id,revision:Id,title:z.string().min(1).max(240),workingArea:GeographyScopeSchema,
  initialCamera:GeographyCameraSchema,
  regions:z.array(z.object({id:Id,label:z.string().min(1).max(240),countryCode:z.string().regex(/^[A-Z]{2}$/u).optional(),area:GeographyAreaSchema,crs:z.string().regex(/^EPSG:[0-9]+$/u).optional()}).strict()).max(1000),
  search:z.object({provider:z.enum(['LOCAL','GEOAPIFY']),coverage:GeographyScopeSchema,dailyLimit:z.number().int().min(1).max(1000000).default(3000),requestsPerSecond:z.number().int().min(1).max(100).default(4)}).strict(),
  maps:z.array(z.object({id:Id,title:z.string().min(1).max(240),revision:Id,file:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.pmtiles$/u),
    sha256:z.string().regex(/^[a-f0-9]{64}$/u),byteSize:z.number().int().positive().safe(),minzoom:z.number().int().min(0).max(22),maxzoom:z.number().int().min(0).max(24),
    coverage:GeographyScopeSchema,vectorSchema:z.literal('PROTOMAPS'),attribution:z.string().min(1).max(2000),offlineAllowed:z.boolean()}).strict()).max(100),
  regional:z.object({coverage:GeographyScopeSchema,maps:z.boolean(),searchDownloads:z.boolean(),routing:z.boolean(),inspection:z.boolean(),access:z.boolean()}).strict().optional(),
  imports:z.object({osmUrl:z.string().url(),countryCodes:z.array(z.string().regex(/^[A-Z]{2}$/u)).max(250)}).strict().optional(),
}).strict().superRefine((p,c)=>{
  for(const key of ['regions','maps'] as const)if(new Set(p[key].map(x=>x.id)).size!==p[key].length)c.addIssue({code:'custom',path:[key],message:'Geographic identifiers must be unique'});
  for(const source of p.maps)if(source.minzoom>source.maxzoom)c.addIssue({code:'custom',path:['maps'],message:'Invalid zoom range'});
});

export type GeographyProfile=z.infer<typeof GeographyProfileSchema>;

/** Boundary points are included. Rings crossing the dateline are unwrapped around the query. */
export function geographyContains(scope:GeographyScope,point:readonly [number,number]):boolean{
  if(!GeographyPointSchema.safeParse(point).success)return false;
  if(scope==='WORLD')return true;
  const ringState=(ring:number[][]):'INSIDE'|'OUTSIDE'|'BOUNDARY'=>{
    const unwrapped:number[][]=[],worldSpan=ring.some((p,i)=>i>0&&Math.abs(p[0]!-ring[i-1]![0]!)===360);
    for(const [lng,lat] of ring){let x=lng!;const previous=unwrapped.at(-1)?.[0];
      if(previous!==undefined&&!worldSpan){while(x-previous>180)x-=360;while(x-previous< -180)x+=360;}
      unwrapped.push([x,lat!]);
    }
    const xs=unwrapped.map(p=>p[0]!),middle=(Math.min(...xs)+Math.max(...xs))/2;
    const x=point[0]+360*Math.round((middle-point[0])/360),y=point[1];let inside=false;
    for(let i=0,j=unwrapped.length-1;i<unwrapped.length;j=i++){
      const [ax,ay]=unwrapped[j] as [number,number],[bx,by]=unwrapped[i] as [number,number];
      if(Math.abs((x-ax)*(by-ay)-(y-ay)*(bx-ax))<1e-9&&x>=Math.min(ax,bx)-1e-10&&x<=Math.max(ax,bx)+1e-10&&y>=Math.min(ay,by)-1e-10&&y<=Math.max(ay,by)+1e-10)return 'BOUNDARY';
      if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
    }return inside?'INSIDE':'OUTSIDE';
  };
  return scope.coordinates.some(p=>ringState(p[0]!)!=='OUTSIDE'&&p.slice(1).every(h=>ringState(h)!=='INSIDE'));
}

export const GlobalGeographicEntrySchema=z.object({origin:z.literal('GEOGRAPHIC'),featureId:z.string().min(1).max(500),name:z.string().min(1).max(500),category:z.string().max(100),
  locality:z.string().max(500).nullable(),localityRelation:z.enum(['WITHIN','NEAR','UNKNOWN']),territory:z.string().max(240).optional(),regionLabel:z.string().max(240).optional(),countryCode:z.string().max(3).optional(),
  location:z.object({type:z.literal('Point'),coordinates:GeographyPointSchema}).strict(),bounds:z.object({west:z.number(),south:z.number(),east:z.number(),north:z.number()}).strict().nullable(),
}).strict();

export const GlobalGeographicResultSchema=z.object({schemaVersion:z.literal(2),contract:z.literal('topomare.geographic-search.v2'),state:z.enum(['READY','UNAVAILABLE','NOT_REQUESTED']),
  entries:z.array(GlobalGeographicEntrySchema).max(100),nextCursor:z.string().max(2048).nullable(),message:z.string().max(500).nullable(),snapshot:z.object({attribution:z.string(),snapshotAt:z.string()}).strict().nullable(),
  provider:z.object({id:z.string(),attribution:z.string(),observedAt:z.string(),kind:z.enum(['LIVE','SNAPSHOT'])}).strict(),coverage:GeographyScopeSchema,
}).strict();

export type GlobalGeographicResult=z.infer<typeof GlobalGeographicResultSchema>;

export const publicGeography=(p:GeographyProfile)=>({schemaVersion:1 as const,id:p.id,revision:p.revision,title:p.title,workingArea:p.workingArea,initialCamera:p.initialCamera,
  regions:p.regions.map(({id,label,countryCode})=>({id,label,...(countryCode?{countryCode}:{})})),search:{provider:p.search.provider,coverage:p.search.coverage},regional:p.regional??null});
