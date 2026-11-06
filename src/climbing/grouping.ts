import {z} from 'zod';
import {RecordIdSchema,type Visibility} from './model.js';

export const GroupingDistancesSchema=z.object({
  sectorMetres:z.number().int().min(1).max(10_000),
  areaMetres:z.number().int().min(1).max(100_000),
  regionMetres:z.number().int().min(1).max(500_000),
}).strict().superRefine((value,ctx)=>{
  if(value.areaMetres<value.sectorMetres||value.regionMetres<value.areaMetres)
    ctx.addIssue({code:'custom',message:'Grouping distances must increase from sector to region'});
});
export type GroupingDistances=z.infer<typeof GroupingDistancesSchema>;
export const GroupingPolicySchema=z.object({schemaVersion:z.literal(1),revision:z.number().int().positive().safe(),
  distances:GroupingDistancesSchema,updatedAt:z.string().datetime({offset:true}),updatedBy:RecordIdSchema.nullable()}).strict();
export type GroupingPolicy=z.infer<typeof GroupingPolicySchema>;
const Counts=z.object({created:z.number().int().nonnegative(),retired:z.number().int().nonnegative(),movedMembers:z.number().int().nonnegative()}).strict();
export const GroupingChangesSchema=z.object({SECTOR:Counts,AREA:Counts,REGION:Counts}).strict();
export const GroupingPreviewRequestSchema=z.object({expectedRevision:z.number().int().positive().safe(),distances:GroupingDistancesSchema}).strict();
export const GroupingPreviewSchema=GroupingPreviewRequestSchema.extend({schemaVersion:z.literal(1),
  stateSha256:z.string().regex(/^[a-f0-9]{64}$/u),changes:GroupingChangesSchema}).strict();
export const GroupingApplySchema=GroupingPreviewRequestSchema.extend({mutationId:z.string().uuid(),stateSha256:z.string().regex(/^[a-f0-9]{64}$/u)}).strict();
export const GroupingReceiptSchema=z.object({schemaVersion:z.literal(1),mutationId:z.string().uuid(),policy:GroupingPolicySchema,changes:GroupingChangesSchema}).strict();
export type GroupKind='SECTOR'|'AREA'|'REGION';
export type GroupMember={id:string;parentId:string|null;pinned:boolean;visibility:Visibility};
export type GroupContainer={id:string;name:string;nameComponents:readonly string[];automatic:boolean;visibility:Visibility};
export type GroupEdge={a:string;b:string;metres:number};
export const visibilityRank:Record<Visibility,number>={PUBLIC:0,MEMBERS:1,PRIVATE:2};
export type GroupPlan={groups:{id:string;members:string[];created:boolean;names:string[]}[];
  moved:{id:string;from:string|null;to:string}[];retired:{id:string;successors:string[]}[]};

/** A distance graph only joins free members. A source-stated parent cannot be
 * merged through a nearby free member. A free connected component joins the
 * nearest pinned group as one component, with stable tie breaking. */
export function planGroups(kind:GroupKind,rawMembers:readonly GroupMember[],rawContainers:readonly GroupContainer[],
  rawEdges:readonly GroupEdge[],identity:(kind:GroupKind,members:readonly string[])=>string):GroupPlan{
  if(rawMembers.length>10_000||rawContainers.length>10_000||rawEdges.length>100_000)throw Error('Grouping exceeds its graph bound');
  const members=[...rawMembers].sort((a,b)=>a.id.localeCompare(b.id)),containers=[...rawContainers].sort((a,b)=>a.id.localeCompare(b.id));
  const byId=new Map(members.map(m=>[m.id,m])),byContainer=new Map(containers.map(c=>[c.id,c]));
  if(byId.size!==members.length||byContainer.size!==containers.length)throw Error('Duplicate grouping identity');
  const pinned=new Map(members.filter(m=>m.pinned).map(m=>{
    if(!m.parentId||!byContainer.has(m.parentId))throw Error('Pinned grouping parent is unavailable');
    return [m.id,m.parentId] as const;
  }));
  const edges=[...rawEdges].map(edge=>{
    if(!byId.has(edge.a)||!byId.has(edge.b)||edge.a===edge.b||!Number.isFinite(edge.metres)||edge.metres<0)throw Error('Invalid grouping edge');
    return edge.a<edge.b?edge:{...edge,a:edge.b,b:edge.a};
  }).filter(edge=>{
    const a=byId.get(edge.a)!,b=byId.get(edge.b)!;
    // A private location or authored name must not shape a public aggregate.
    // Explicit source membership is retained, but does not offer its protected
    // parent as a destination for a newly public free member.
    if(a.pinned&&b.pinned)return false;
    if(!a.pinned&&!b.pinned)return a.visibility===b.visibility;
    const anchor=a.pinned?a:b,free=a.pinned?b:a,parent=byContainer.get(anchor.parentId!)!;
    return visibilityRank[anchor.visibility]<=visibilityRank[free.visibility]&&
      visibilityRank[parent.visibility]<=visibilityRank[free.visibility];
  }).sort((a,b)=>a.metres-b.metres||a.a.localeCompare(b.a)||a.b.localeCompare(b.b));
  const adjacent=new Map(members.filter(m=>!m.pinned).map(m=>[m.id,[] as string[]]));
  for(const edge of edges)if(!pinned.has(edge.a)&&!pinned.has(edge.b)){
    adjacent.get(edge.a)!.push(edge.b);adjacent.get(edge.b)!.push(edge.a);
  }
  const parts:{members:string[];pinnedId?:string}[]=[],seen=new Set<string>();
  const fixed=new Map<string,string[]>();for(const [id,parent] of pinned){const group=fixed.get(parent)??[];group.push(id);fixed.set(parent,group);}
  const loose:string[][]=[],component=new Map<string,number>();
  for(const member of members){
    if(member.pinned||seen.has(member.id))continue;
    const group:string[]=[],pending=[member.id];seen.add(member.id);
    while(pending.length){const id=pending.pop()!;group.push(id);
      for(const next of adjacent.get(id)!)if(!seen.has(next)){seen.add(next);pending.push(next);}}
    group.sort();for(const id of group)component.set(id,loose.length);loose.push(group);
  }
  const attachment=new Map<number,string>();
  for(const edge of edges){
    const index=component.get(edge.a)??component.get(edge.b),parent=pinned.get(edge.a)??pinned.get(edge.b);
    if(index!==undefined&&parent&&!attachment.has(index))attachment.set(index,parent);
  }
  loose.forEach((group,index)=>{const parent=attachment.get(index);
    if(parent)fixed.get(parent)!.push(...group);else parts.push({members:group});});
  parts.unshift(...[...fixed].sort(([a],[b])=>a.localeCompare(b)).map(([pinnedId,members])=>({pinnedId,members:members.sort()})));
  const chosen=new Map<number,string>(),used=new Set<string>();
  parts.forEach((part,index)=>{if(part.pinnedId){chosen.set(index,part.pinnedId);used.add(part.pinnedId);}});
  const offers=parts.flatMap((part,index)=>{
    const overlap=new Map<string,number>();for(const id of part.members){const parent=byId.get(id)!.parentId;
      if(parent&&byContainer.get(parent)?.automatic&&byContainer.get(parent)!.visibility===byId.get(id)!.visibility)
        overlap.set(parent,(overlap.get(parent)??0)+1);}
    return [...overlap].map(([id,overlap])=>({index,id,overlap}));})
    .sort((a,b)=>b.overlap-a.overlap||a.id.localeCompare(b.id)||a.index-b.index);
  for(const offer of offers)if(!chosen.has(offer.index)&&!used.has(offer.id)){chosen.set(offer.index,offer.id);used.add(offer.id);}
  const groups=parts.map((part,index)=>{
    const retained=chosen.get(index),id=retained??RecordIdSchema.parse(identity(kind,part.members));
    if(!retained&&(used.has(id)||byContainer.has(id)))throw Error('Generated grouping identity already exists');used.add(id);
    const contributors=new Set(part.members.flatMap(member=>byId.get(member)!.parentId?[byId.get(member)!.parentId!]:[]));
    const original=byContainer.get(id);
    const names=part.pinnedId?original?.nameComponents.length?[...original.nameComponents]:original?[original.name]:[]:
      mergedGroupNames(kind,[...(original?[original]:[]),...[...contributors].sort().flatMap(key=>{const value=byContainer.get(key);
        return value&&key!==id&&value.visibility===byId.get(part.members[0]!)!.visibility?[value]:[];})]);
    return {id,members:part.members,created:!retained,names};
  });
  const owner=new Map(groups.flatMap(group=>group.members.map(id=>[id,group.id] as const)));
  const successors=new Map<string,Set<string>>();for(const member of members)if(member.parentId){
    const next=successors.get(member.parentId)??new Set<string>();next.add(owner.get(member.id)!);successors.set(member.parentId,next);}
  return {groups,moved:members.flatMap(member=>{const to=owner.get(member.id)!;return member.parentId===to?[]:[{id:member.id,from:member.parentId,to}];}),
    retired:containers.filter(c=>c.automatic&&!used.has(c.id)).map(container=>({id:container.id,
      successors:[...successors.get(container.id)??[]].sort()}))};
}

export function mergedGroupNames(kind:GroupKind,groups:readonly Pick<GroupContainer,'id'|'name'|'nameComponents'>[]):string[]{
  const seen=new Set<string>(),names:string[]=[];
  for(const group of groups)for(const name of group.nameComponents.length?group.nameComponents:[group.name]){
    const key=name.normalize('NFC').trim();
    if(!key||seen.has(key)||key.toLowerCase()===`${kind.toLowerCase()} ${group.id.slice(0,8)}`)continue;
    seen.add(key);names.push(name);
  }
  return names;
}
