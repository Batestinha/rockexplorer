import {z} from 'zod';
import {givenApproachName} from './approach-name.js';
/** Unknown names are absent facts, never generated place names. */
export const OptionalPathNameSchema=z.string().trim().max(240).nullable().optional().transform(value=>value||null);
export const PatchPathNameSchema=z.string().trim().max(240).nullable().transform(value=>value||null).optional();
/** An approach's producer placeholder ("Approach") is no name (2.8.2); for a translated title use approachDisplayName. */
export function pathDisplayName(name:string|null|undefined,kind:'trail'|'approach',id?:string):string{
  return (kind==='approach'?givenApproachName(name):name)||`${kind==='trail'?'Unnamed trail':'Unnamed approach'}${id?' · '+id.slice(0,8):''}`;
}
