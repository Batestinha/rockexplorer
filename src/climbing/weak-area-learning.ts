import {z} from 'zod';

export const WeakAreaBagSchema=z.object({
  placeId:z.string().min(1),evidenceKey:z.string().min(1),evidenceSha256:z.string().regex(/^[a-f0-9]{64}$/u),
  kind:z.enum(['BOULDER','LOW_CLIFF','SECTOR','AREA']),spatialGroup:z.string(),partition:z.enum(['TRAIN','VALIDATION','TEST','BUFFER']),
  confidenceLevel:z.number().positive().max(1).nullable(),
  scanJobIds:z.array(z.string().uuid()).min(1).max(1024),
  candidates:z.array(z.object({id:z.string().uuid(),sourceSha256:z.string().regex(/^[a-f0-9]{64}$/u),
    features:z.array(z.number().finite().min(0).max(1)).length(10)}).strict()).max(4096),
}).strict();
export type WeakAreaBag=z.infer<typeof WeakAreaBagSchema>;
export const WEAK_AREA_LOSS_WEIGHT=0.1;
export function areaTrainingBags(bags:readonly WeakAreaBag[]):WeakAreaBag[]{
  let candidates=0;const selected:WeakAreaBag[]=[],seen=new Set<string>();
  for(const input of [...bags].sort((a,b)=>a.placeId.localeCompare(b.placeId))){
    const bag=WeakAreaBagSchema.parse(input);
    if(bag.partition!=='TRAIN'||!bag.candidates.length)continue;
    if(seen.has(bag.placeId))throw Error('Count a physical place once in area learning');seen.add(bag.placeId);
    // Never truncate a bag: the omitted candidate could be its only positive.
    if(candidates+bag.candidates.length>8192)continue;candidates+=bag.candidates.length;selected.push(bag);
  }
  return selected;
}

/** The *whole* uncertainty area must stay in one geographic partition, including
 * the separation margin. Assigning just its centre would leak training terrain. */
export function areaFitsLearningGroup(bounds:{west:number;south:number;east:number;north:number},groupX:number,groupY:number):boolean{
  return [bounds.west,bounds.south,bounds.east,bounds.north,groupX,groupY].every(Number.isFinite)&&
    bounds.west<=bounds.east&&bounds.south<=bounds.north&&
    bounds.west>=groupX*10_000+500&&bounds.east<=(groupX+1)*10_000-500&&
    bounds.south>=groupY*10_000+500&&bounds.north<=(groupY+1)*10_000-500;
}

/** Multiple-instance positive-bag loss. Candidate membership is latent: this
 * returns a gradient, never a positive label for an individual candidate. Empty
 * bags are missing detections, not negative examples. Strong held-out labels
 * still determine whether the resulting ranker may be activated. */
export function weakAreaGradient(weights:readonly number[],bags:readonly WeakAreaBag[]):number[]{
  if(weights.length!==11||!weights.every(Number.isFinite))throw Error('Invalid point ranker weights');
  const gradient=Array<number>(11).fill(0),unique=new Map<string,WeakAreaBag>();
  for(const bag of bags){
    if(bag.partition!=='TRAIN'||!bag.candidates.length)continue;
    if(unique.has(bag.placeId))throw Error('Count a physical place once in area learning');unique.set(bag.placeId,bag);
  }
  if(!unique.size)return gradient;
  for(const bag of unique.values()){
    const logits=bag.candidates.map(c=>c.features.reduce((sum,x,i)=>sum+weights[i+1]!*x,weights[0]!));
    const maximum=Math.max(...logits),chosen=logits.flatMap((score,i)=>Math.abs(score-maximum)<1e-12?[bag.candidates[i]!]:[]);
    const probability=1/(1+Math.exp(-Math.max(-30,Math.min(30,maximum))));
    // Unknown confidence changes training influence, not the stored source claim.
    const influence=WEAK_AREA_LOSS_WEIGHT*(bag.confidenceLevel??0.5)/unique.size;
    const error=(probability-1)*influence/chosen.length;
    for(const candidate of chosen){gradient[0]!+=error;for(let i=0;i<10;i++)gradient[i+1]!+=error*candidate.features[i]!;}
  }
  return gradient;
}
