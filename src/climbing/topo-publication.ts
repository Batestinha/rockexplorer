import {z} from 'zod';
const Id=z.string().min(1).max(512);
const Sha=z.string().regex(/^[a-f0-9]{64}$/u);
export const TopoPublicationV2Schema=z.object({
  contract:z.literal('rocksuite.topo-publication.v2'),renderer:z.literal('rocksuite.topo-renderer.v2'),
  viewId:Id,revisionId:Id,imageSha256:Sha,photoSha256:Sha,originalSha256:Sha,
  preparationEvidenceId:Id.nullable(),verificationEvidenceId:Id,
  expectedClimbIds:z.array(Id).min(1).max(256),
  routes:z.array(z.object({climbId:Id,kind:z.enum(['PROBLEM','ROUTE','PITCH']),number:z.number().int().positive(),
    color:z.string().regex(/^#[a-f0-9]{6}$/iu),start:z.tuple([z.number().finite().nonnegative(),z.number().finite().nonnegative()]),
    inkPixels:z.number().int().positive(),labelDrawn:z.literal(true)}).strict()).min(1).max(256),
}).strict().superRefine((p,ctx)=>{
  const expected=[...p.expectedClimbIds].sort(),actual=p.routes.map(r=>r.climbId).sort();
  if(new Set(expected).size!==expected.length||JSON.stringify(expected)!==JSON.stringify(actual))
    ctx.addIssue({code:'custom',message:'Every expected climb requires independently verified ink and a label'});
  const ordered=[...p.routes].sort((a,b)=>a.number-b.number);
  if(ordered.some((r,i)=>r.number!==i+1||i>0&&r.start[0]<ordered[i-1]!.start[0]))
    ctx.addIssue({code:'custom',message:'Topo numbering is consecutive from left to right for this revision'});
});
export type TopoPublicationV2=z.infer<typeof TopoPublicationV2Schema>;
/** Identity by exact view bytes, not record count, label, source or guessed crop. */
export function uniqueImageViews<T extends {id:string;sha256?:string|null|undefined}>(images:readonly T[]):T[]{
  const seen=new Set<string>();return images.filter(image=>{const key=image.sha256??image.id;if(seen.has(key))return false;seen.add(key);return true;});
}
export function verifiedTopoClimbIds(presentation:{routes:readonly {problemId:string;labelDrawn:boolean}[]}|undefined):string[]{
  return presentation?.routes.filter(route=>route.labelDrawn).map(route=>route.problemId)??[];
}
