/** Coordinate queries typed into place search: decimal degrees, degrees and
 * decimal minutes, or degrees/minutes/seconds, with or without hemisphere
 * letters (N/S/E/W, Portuguese O for oeste), and geo: URIs. Latitude comes
 * first unless hemisphere letters or an out-of-range latitude say otherwise. */
export type CoordinatePoint={latitude:number;longitude:number};
export const COORDINATE_ENTRY_CATEGORY='COORDINATES';
const COORDINATE_FEATURE_PREFIX='coordinates:';

type Axis={value:number;hemisphere?:'N'|'S'|'E'|'W'};
const HEMISPHERES:Record<string,Axis['hemisphere']>={N:'N',S:'S',E:'E',W:'W',O:'W'};
// One axis: optional leading hemisphere, signed degrees, optional minutes and
// seconds, optional trailing hemisphere. Unicode prime marks are accepted.
const NUMBER='[+\\-−]?\\d+(?:[.,]\\d+)?';
const AXIS=new RegExp(`^\\s*([NSEWO])?\\s*(${NUMBER})\\s*(?:°|º|˚)?\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*(?:'|′|’)\\s*(?:(\\d+(?:[.,]\\d+)?)\\s*(?:"|″|”|''|′′)?\\s*)?)?([NSEWO])?\\s*$`,'iu');

function axis(text:string):Axis|undefined{
  const match=AXIS.exec(text);if(!match)return undefined;
  const [,before,degreesText,minutesText,secondsText,after]=match;
  if(before&&after)return undefined;
  const number=(value:string)=>Number(value.replace(',','.').replace('−','-'));
  const degrees=number(degreesText!),minutes=minutesText?number(minutesText):0,seconds=secondsText?number(secondsText):0;
  if(minutes>=60||seconds>=60)return undefined;
  // Minutes and seconds refine whole degrees only (38.5°30' is not a coordinate).
  if((minutesText||secondsText)&&!Number.isInteger(degrees))return undefined;
  if(secondsText&&minutesText&&!Number.isInteger(number(minutesText)))return undefined;
  const negative=degrees<0||Object.is(degrees,-0)||/^[-−]/u.test(degreesText!);
  const magnitude=Math.abs(degrees)+minutes/60+seconds/3600;
  const letter=(before??after)?.toUpperCase(),hemisphere=letter?HEMISPHERES[letter]:undefined;
  if(hemisphere&&negative)return undefined;
  const value=hemisphere==='S'||hemisphere==='W'||negative?-magnitude:magnitude;
  return hemisphere?{value,hemisphere}:{value};
}

/** Splits "a, b", "a; b", "a b" and "a,b" while keeping decimal commas
 * ("38,72 -9,14") and DMS spacing ("38° 43' 20\" N 9° 8' W") intact. */
function pairs(text:string):[string,string][]{
  const out:[string,string][]=[];
  for(const separator of [';','\t'])if(text.includes(separator)){const parts=text.split(separator);if(parts.length===2)out.push([parts[0]!,parts[1]!]);}
  const commas=[...text.matchAll(/,/gu)].map(m=>m.index!);
  for(const at of commas)out.push([text.slice(0,at),text.slice(at+1)]);
  // A hemisphere letter ends the first axis: "38°43'20"N 9°8'21"W", "N38.7 W9.1".
  const letter=/[NSEWO](?=\s*[NSEWO]?\s*[+\-−]?\d)/giu;
  for(const m of text.matchAll(letter)){const end=m.index!+1;if(end<text.length&&/\d/u.test(text.slice(0,m.index)))out.push([text.slice(0,end),text.slice(end)]);}
  for(const m of text.matchAll(/\s+/gu))out.push([text.slice(0,m.index),text.slice(m.index!+m[0].length)]);
  return out.filter(([a,b])=>a.trim()&&b.trim());
}

export function parseCoordinateQuery(input:string):CoordinatePoint|null{
  let text=input.trim().replace(/^geo:/iu,'').replace(/\?.*$/u,'').replace(/^@/u,'');
  if(!text||text.length>80||!/\d/u.test(text))return null;
  text=text.replace(/\s+/gu,' ').replace(/^\(|\)$/gu,'');
  // Bare integer pairs ("5 6") are more likely grades or counts than places.
  if(!/[.°º˚'′’"″”NSEWO]|\d,\d/iu.test(text))return null;
  for(const [first,second] of pairs(text)){
    const a=axis(first),b=axis(second);if(!a||!b)continue;
    const latitudeLetter=(h:Axis['hemisphere'])=>h==='N'||h==='S',longitudeLetter=(h:Axis['hemisphere'])=>h==='E'||h==='W';
    let latitude:Axis,longitude:Axis;
    if(latitudeLetter(a.hemisphere)||longitudeLetter(b.hemisphere)){latitude=a;longitude=b;}
    else if(longitudeLetter(a.hemisphere)||latitudeLetter(b.hemisphere)){latitude=b;longitude=a;}
    // Unlabelled pairs are latitude first, as Google Maps and GPS apps copy
    // them; an impossible latitude means the pair was typed longitude first.
    else if(Math.abs(a.value)>90&&Math.abs(b.value)<=90){latitude=b;longitude=a;}
    else {latitude=a;longitude=b;}
    if(latitude.hemisphere&&!latitudeLetter(latitude.hemisphere))continue;
    if(longitude.hemisphere&&!longitudeLetter(longitude.hemisphere))continue;
    if(Math.abs(latitude.value)>90||Math.abs(longitude.value)>180)continue;
    return {latitude:latitude.value,longitude:longitude.value};
  }
  return null;
}

export function formatCoordinatePoint(point:CoordinatePoint,digits=6){
  return `${point.latitude.toFixed(digits)}, ${point.longitude.toFixed(digits)}`;
}

/** A search result for a typed coordinate, shaped like a geographic entry so
 * both applications can select, mark and route to it like any other place. */
export function coordinateGeographicEntry(point:CoordinatePoint){
  const name=formatCoordinatePoint(point);
  return {featureId:COORDINATE_FEATURE_PREFIX+name.replace(' ',''),name,category:COORDINATE_ENTRY_CATEGORY,locality:null,
    localityRelation:'UNKNOWN' as const,location:{type:'Point' as const,coordinates:[point.longitude,point.latitude] as [number,number]},bounds:null};
}
export function isCoordinateEntry(entry:{featureId:string;category:string}){
  return entry.category===COORDINATE_ENTRY_CATEGORY&&entry.featureId.startsWith(COORDINATE_FEATURE_PREFIX);
}
