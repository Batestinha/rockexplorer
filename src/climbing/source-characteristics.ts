import {ROCK_TYPE_LEAVES} from '../map/rock-types.js';
import {QualityCharacteristicValueV1Schema,RockTypeCharacteristicValueV1Schema} from './characteristics.js';
import type {z} from 'zod';

type Quality=z.infer<typeof QualityCharacteristicValueV1Schema>;
type RockType=z.infer<typeof RockTypeCharacteristicValueV1Schema>;

/** A climb's printed rating read as stars: "★★", "**", "3" and a printed "0" (no stars).
 * Filled and empty stars ("★★☆") print the scale itself, so only then is its top recorded.
 * Words ("Five-star route.", "muito boa") are a description, not a rating, and give nothing. */
export function qualityFromPrinted(printed:string):Quality|null{
  const text=printed.trim();
  let value:Quality|null=null;
  const symbols=/^([★*]*)(☆*)$/u.exec(text);
  if(symbols&&text){const stars=[...symbols[1]!].length,empty=[...symbols[2]!].length;value=empty?{stars,outOf:stars+empty}:{stars};}
  else if(/^\d{1,2}$/u.test(text))value={stars:Number(text)};
  const parsed=value?QualityCharacteristicValueV1Schema.safeParse(value):null;
  return parsed?.success?parsed.data:null;
}

const normalize=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[.\s]+$/u,'').replace(/\s+/gu,' ').trim();
const leafByName=new Map<string,string>();
for(const leaf of ROCK_TYPE_LEAVES)for(const name of [leaf.name,leaf.portuguese,...leaf.aliases??[]])leafByName.set(normalize(name),leaf.id);

/** The rock a climb is printed on ("Granite", "Limestone and Marble", "calcário"): the words are kept,
 * and the shared rock types they name exactly are listed. A part that names no rock type exactly
 * ("basalt dike") adds nothing; it is never matched by resemblance. Long descriptions are not a rock type. */
export function rockTypeFromPrinted(printed:string):RockType|null{
  const text=printed.trim().replace(/\s+/gu,' ');
  if(!text||text.length>240)return null;
  const ids:string[]=[];
  for(const part of normalize(text).split(/\s*(?:,|;|\/|&|\+|\band\b|\be\b)\s*/u)){
    const id=part?leafByName.get(part):undefined;if(id&&!ids.includes(id))ids.push(id);
  }
  const parsed=RockTypeCharacteristicValueV1Schema.safeParse(ids.length?{printed:text,rockTypeIds:ids.slice(0,8)}:{printed:text});
  return parsed.success?parsed.data:null;
}
