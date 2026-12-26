// GeoTIFF keys, as used by GeoTIFF files and by the projection records of LAS point clouds.
export interface GeoKeys{projected:number|null;geographic:number|null;vertical:number|null;linearUnit:number|null;verticalUnit:number|null;citation:string|null}
const USER_DEFINED=32767;
/** Read a GeoKey directory. Values held in the ASCII parameters are resolved; undefined and user-defined codes become null. */
export function readGeoKeys(directory:ArrayLike<number>,asciiParameters=''):GeoKeys{
  const keys:GeoKeys={projected:null,geographic:null,vertical:null,linearUnit:null,verticalUnit:null,citation:null};
  const count=directory[3]??0;
  for(let index=0;index<count;index++){
    const at=4+index*4,key=directory[at],location=directory[at+1],length=directory[at+2]??0,value=directory[at+3]??0;
    if(key===undefined)break;
    if(location===34737){
      const text=asciiParameters.slice(value,value+length).replace(/\|$/u,'');
      if(key===1026||key===3073||key===2049)keys.citation??=text||null;
      continue;
    }
    if(location!==0||value===0||value===USER_DEFINED)continue;
    if(key===3072)keys.projected=value;else if(key===2048)keys.geographic=value;else if(key===4096)keys.vertical=value;
    else if(key===3076)keys.linearUnit=value;else if(key===4099)keys.verticalUnit=value;
  }
  return keys;
}
/** EPSG unit of measure codes that occur in practice. */
export const unitOfMeasure=(code:number|null)=>code===9001?'metre' as const:code===9002?'foot' as const:code===9003?'us-survey-foot' as const:null;
export const systemOf=(keys:GeoKeys)=>keys.projected?'EPSG:'+keys.projected:keys.geographic?'EPSG:'+keys.geographic:null;
/** The vertical unit named in WKT's vertical part, if it has one. */
export function wktVerticalUnit(wkt:string){
  const vertical=/VERT(?:_CS|CRS|ICALCRS)\s*\[[\s\S]*?(?:UNIT|LENGTHUNIT)\s*\[\s*"([^"]+)"\s*,\s*([0-9.eE+-]+)/iu.exec(wkt);
  if(!vertical)return null;
  const metres=Number(vertical[2]);
  return Math.abs(metres-1)<1e-9?'metre' as const:Math.abs(metres-0.3048)<1e-9?'foot' as const:Math.abs(metres-1200/3937)<1e-9?'us-survey-foot' as const:null;
}
