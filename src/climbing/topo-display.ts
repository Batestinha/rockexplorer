import {TopoPreparationSchema} from './ingestion-preparation.js';

/** Source line coordinates are not permission to draw over printed ink. The
 * exact photo bytes need an accepted cleanup verdict before adding a layer. */
export function canOverlaySourcePhoto(photo:{kind:string;sha256?:string|null|undefined;preparation?:unknown;documentaryPhoto?:unknown},preparations:unknown=[]):boolean{
  if(photo.documentaryPhoto||photo.kind!=='PHOTO'||!photo.sha256)return false;
  const candidates=photo.preparation===undefined?(Array.isArray(preparations)?preparations:[]):[photo.preparation];
  return candidates.some(value=>{
    const parsed=TopoPreparationSchema.safeParse(value);
    return parsed.success&&parsed.data.outputSha256===photo.sha256&&
      ['CLEANED','ALREADY_CLEAN'].includes(parsed.data.outcome);
  });
}
