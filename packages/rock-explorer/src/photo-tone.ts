import type {Slide} from './album'

export const photoTone = 'photo-v1'

/** Only the gallery opts into display derivatives. A source view, a guide
 * page, a map and an illustration always request the unmodified digest. */
export function toneQuery(image:Slide) {
  if(image.documentaryPhoto||image.id==='climb-plate:'+image.sha256||image.id==='guide-plate:'+image.sha256||image.status!=='READY'||image.frame||image.beforeCleanup||image.crop)return ''
  if(image.kind==='PHOTO'&&!image.publication)return '?tone='+photoTone
  const p=image.publication
  if(image.kind==='TOPO'&&p?.imageSha256===image.sha256&&p?.revisionId===image.revisionId&&
     p?.photoSha256&&p.photoSha256!==image.sha256&&/^[a-f0-9]{64}$/.test(p.photoSha256)&&
     image.background?.sha256===p.photoSha256)
    return '?tone='+photoTone+'&background='+p.photoSha256
  return ''
}
