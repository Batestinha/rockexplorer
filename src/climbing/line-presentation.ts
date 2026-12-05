export type PendingClimbLine={reason:string;originalPhotoSha256?:string|undefined;projectedPhotoSha256?:string|undefined};

/** Present only processing explicitly stated by the owner. Missing artwork has no status by itself. */
export function climbPendingLines(details:unknown):PendingClimbLine[]{
  if(!details||typeof details!=='object'||!('processing' in details)||!Array.isArray(details.processing))return [];
  return details.processing.flatMap(entry=>{
    if(!entry||entry.element!=='line'||entry.status!=='PENDING'||typeof entry.reason!=='string'||!entry.reason.trim())return [];
    const valid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
    const source=entry.source;
    if(!source||typeof source.sourceDocumentId!=='string'||!source.sourceDocumentId||!valid(source.sourceSha256)||
      !Array.isArray(source.evidenceIds)||!source.evidenceIds.length||
      !source.evidenceIds.every((id:unknown)=>typeof id==='string'&&id.length>0))return [];
    const original=source.originalPhotoSha256,projected=source.projectedPhotoSha256;
    return [{reason:entry.reason,...(valid(original)?{originalPhotoSha256:original}:{}),
      ...(valid(projected)?{projectedPhotoSha256:projected}:{})}];
  });
}
export function climbLinePendingReason(details:unknown):string|undefined{
  const reasons=[...new Set(climbPendingLines(details).map(line=>line.reason))];
  return reasons.length?reasons.join(' · '):undefined;
}
export function pendingLinesForPhoto(lines:readonly PendingClimbLine[],...identities:(string|null|undefined)[]){
  const identified=identities.some(Boolean);
  return lines.filter(line=>!line.originalPhotoSha256||!identified||identities.includes(line.originalPhotoSha256)||
    Boolean(line.projectedPhotoSha256&&identities.includes(line.projectedPhotoSha256)));
}
