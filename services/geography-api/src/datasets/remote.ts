// Remote dataset services, reached under the same network controls as every other remote source: credential-free
// HTTPS on port 443, a host that resolves only to public addresses, the resolved address pinned for the request, no
// redirects, bounded responses and a deadline.
import {lookup} from 'node:dns/promises';
import {request as httpsRequest} from 'node:https';
import {coordinateSystemIdentity} from '@topomare/geography-contracts';
import {publicIpv4,publicSourceUrl} from '../scanning-source-adapters.js';
import {InspectionError,type ByteSource} from './byte-source.js';
import type {LayerFacts} from './inspect-vector.js';

export interface RemoteAnswer{status:number;type:string;bytes:Uint8Array;total:number|null}
export type RemoteRead=(url:URL,options:{accept:string;limit:number;range?:[number,number]},signal:AbortSignal)=>Promise<RemoteAnswer>;

export const readRemote:RemoteRead=async(value,options,outer)=>{
  const signal=AbortSignal.any([outer,AbortSignal.timeout(30_000)]),url=publicSourceUrl(value);
  signal.throwIfAborted();
  const addresses=await lookup(url.hostname,{family:4,all:true});
  if(!addresses.length||addresses.some(item=>!publicIpv4(item.address)))throw new InspectionError('invalid','The host must resolve only to public addresses');
  const address=addresses[0]!.address;
  return new Promise<RemoteAnswer>((resolve,reject)=>{
    const request=httpsRequest(url,{signal,family:4,lookup:(_host,_options,callback)=>callback(null,address,4),
      headers:{accept:options.accept,'accept-encoding':'identity','user-agent':'RockExplorer-dataset-catalogue/1',
        ...(options.range?{range:`bytes=${options.range[0]}-${options.range[1]}`}:{})}},response=>{
      const status=response.statusCode??0;
      // A redirect is an answer, never followed: the administrator registers the address that actually serves the data.
      if(status!==200&&status!==206){response.resume();resolve({status,type:'',bytes:new Uint8Array(),total:null});return;}
      if(response.headers['content-encoding']&&response.headers['content-encoding']!=='identity'){response.destroy();reject(new InspectionError('unsupported','The service compressed an answer it was asked not to'));return;}
      const chunks:Buffer[]=[];let length=0;
      response.on('data',(chunk:Buffer)=>{length+=chunk.length;if(length>options.limit){response.destroy(new InspectionError('too_large','The service answered with more than this service accepts'));return;}chunks.push(chunk);});
      response.on('error',reject);
      response.on('end',()=>{
        const range=/\/([0-9]+)$/u.exec(String(response.headers['content-range']??''));
        resolve({status,type:String(response.headers['content-type']??'').split(';')[0]!.trim().toLowerCase(),bytes:Buffer.concat(chunks),
          total:range?Number(range[1]):status===200&&response.headers['content-length']?Number(response.headers['content-length']):null});
      });
    });
    request.on('error',reject);request.setTimeout(30_000,()=>request.destroy(new InspectionError('invalid','The service did not answer in time')));request.end();
  });
};

/** A remote file read by byte range, for cloud-optimised rasters and point clouds. Reads are cached by block. */
export async function remoteSource(url:URL,read:RemoteRead,signal:AbortSignal):Promise<ByteSource>{
  const block=256*1024,cache=new Map<number,Uint8Array>();
  const first=await read(url,{accept:'*/*',limit:block,range:[0,block-1]},signal);
  if(first.status!==206||first.total===null)throw new InspectionError('unsupported','The server does not serve byte ranges, which a remote file needs');
  cache.set(0,first.bytes);
  const size=first.total;
  return {name:decodeURIComponent(url.pathname.split('/').at(-1)||url.hostname),size,
    async read(offset,length){
      const end=Math.min(size,offset+length),out=new Uint8Array(Math.max(0,end-offset));
      for(let index=Math.floor(offset/block);index*block<end;index++){
        let bytes=cache.get(index);
        if(!bytes){
          if(cache.size>=64)throw new InspectionError('too_large','Inspecting this remote file needs more reads than allowed');
          const answer=await read(url,{accept:'*/*',limit:block,range:[index*block,Math.min(size,(index+1)*block)-1]},signal);
          if(answer.status!==206)throw new InspectionError('invalid',`The server answered ${answer.status} to a range request`);
          cache.set(index,bytes=answer.bytes);
        }
        const from=Math.max(offset,index*block),to=Math.min(end,index*block+bytes.byteLength);
        if(to>from)out.set(bytes.subarray(from-index*block,to-index*block),from-offset);
      }
      return out;
    }};
}

const xmlText=(bytes:Uint8Array)=>{
  const text=new TextDecoder('utf-8').decode(bytes);
  if(/<!DOCTYPE|<!ENTITY/iu.test(text.slice(0,65536)))throw new InspectionError('unsupported','The service answered with a document type, which is not accepted');
  return text;
};
const all=(xml:string,name:string)=>[...xml.matchAll(new RegExp(`<(?:[A-Za-z0-9]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${name}>`,'gu'))].map(match=>match[1]!);
const one=(xml:string,name:string)=>all(xml,name)[0]?.replace(/<[^>]+>/gu,'').trim();
const corner=(text:string|undefined)=>{const [x,y]=(text??'').trim().split(/\s+/u).map(Number);return Number.isFinite(x)&&Number.isFinite(y)?[x!,y!] as const:null;};
function capabilitiesUrl(base:string,service:'WMTS'|'WFS'){
  const url=publicSourceUrl(base);
  if(!/capabilities/iu.test(url.pathname+url.search)){url.searchParams.set('SERVICE',service);url.searchParams.set('REQUEST','GetCapabilities');}
  return url;
}
export interface TileFacts{template:string;minZoom:number;maxZoom:number;tileMatrixSets:string[];formats:string[];layers:string[];
  bounds:[number,number,number,number]|null;crs:string|null;title:string|null}

export async function inspectWmts(base:string,layer:string|undefined,read:RemoteRead,signal:AbortSignal):Promise<TileFacts>{
  const answer=await read(capabilitiesUrl(base,'WMTS'),{accept:'application/xml, text/xml',limit:8*1024*1024},signal);
  if(answer.status!==200)throw new InspectionError('invalid',`The service answered ${answer.status} to GetCapabilities`);
  const xml=xmlText(answer.bytes);
  if(!/<(?:[A-Za-z0-9]+:)?Capabilities[\s>]/u.test(xml.slice(0,65536)))throw new InspectionError('not_this_format','The address does not serve WMTS capabilities');
  const contents=all(xml,'Contents')[0]??'',layers=all(contents,'Layer').map(body=>({body,id:one(body,'Identifier')??''})).filter(entry=>entry.id);
  if(!layers.length)throw new InspectionError('invalid','The service offers no layers');
  const chosen=layer?layers.find(entry=>entry.id===layer):layers[0];
  if(!chosen)throw new InspectionError('invalid',`The service has no layer named ${layer}`);
  const sets=all(chosen.body,'TileMatrixSetLink').map(link=>one(link,'TileMatrixSet')??'').filter(Boolean),formats=all(chosen.body,'Format').map(text=>text.trim());
  // Zoom levels and the system come from the first linked tile matrix set, defined outside the layer.
  const definitions=all(contents.replace(/<(?:[A-Za-z0-9]+:)?Layer[\s>][\s\S]*?<\/(?:[A-Za-z0-9]+:)?Layer>/gu,''),'TileMatrixSet');
  const definition=definitions.find(body=>one(body,'Identifier')===sets[0]),levels=definition?all(definition,'TileMatrix').length:0;
  const box=all(chosen.body,'WGS84BoundingBox')[0],lower=box?corner(one(box,'LowerCorner')):null,upper=box?corner(one(box,'UpperCorner')):null;
  const resource=/<(?:[A-Za-z0-9]+:)?ResourceURL[^>]*\bresourceType="tile"[^>]*\btemplate="([^"]+)"|<(?:[A-Za-z0-9]+:)?ResourceURL[^>]*\btemplate="([^"]+)"[^>]*\bresourceType="tile"/u.exec(chosen.body);
  return {template:(resource?.[1]??resource?.[2]??base).replace(/&amp;/gu,'&').slice(0,2000),minZoom:0,maxZoom:Math.max(0,levels-1),tileMatrixSets:sets.slice(0,40),formats:formats.slice(0,20),
    layers:layers.map(entry=>entry.id).slice(0,200),bounds:lower&&upper?[lower[0],lower[1],upper[0],upper[1]]:null,
    crs:definition?coordinateSystemIdentity(one(definition,'SupportedCRS')??'')??null:null,title:one(chosen.body,'Title')??null};
}

export async function inspectXyz(template:string,read:RemoteRead,signal:AbortSignal):Promise<TileFacts>{
  if(!['{z}','{x}','{y}'].every(part=>template.includes(part)))throw new InspectionError('invalid','A tile address needs {z}, {x} and {y}');
  const tile=template.replaceAll('{z}','0').replaceAll('{x}','0').replaceAll('{y}','0');
  const answer=await read(publicSourceUrl(tile),{accept:'image/*',limit:4*1024*1024},signal);
  if(answer.status!==200)throw new InspectionError('invalid',`The service answered ${answer.status} for its first tile`);
  const magic=answer.bytes,format=magic[0]===0x89&&magic[1]===0x50?'image/png':magic[0]===0xff&&magic[1]===0xd8?'image/jpeg':magic[0]===0x52&&magic[8]===0x57?'image/webp':null;
  if(!format)throw new InspectionError('unsupported','The service did not answer with a PNG, JPEG or WebP image');
  // The tiling scheme is Web Mercator by construction; the deepest zoom is the administrator's to state.
  return {template,minZoom:0,maxZoom:19,tileMatrixSets:['WebMercatorQuad'],formats:[format],layers:[],bounds:[-180,-85.0511,180,85.0511],crs:'EPSG:3857',title:null};
}

export interface WfsFacts{layers:LayerFacts[];crs:string|null;bounds:[number,number,number,number]|null;version:string|null;title:string|null}
export async function inspectWfs(base:string,layer:string|undefined,read:RemoteRead,signal:AbortSignal):Promise<WfsFacts>{
  const answer=await read(capabilitiesUrl(base,'WFS'),{accept:'application/xml, text/xml',limit:8*1024*1024},signal);
  if(answer.status!==200)throw new InspectionError('invalid',`The service answered ${answer.status} to GetCapabilities`);
  const xml=xmlText(answer.bytes);
  if(!/<(?:[A-Za-z0-9]+:)?WFS_Capabilities[\s>]/u.test(xml.slice(0,65536)))throw new InspectionError('not_this_format','The address does not serve WFS capabilities');
  const types=all(xml,'FeatureType').map(body=>({name:one(body,'Name')??'',crs:one(body,'DefaultCRS')??one(body,'DefaultSRS')??one(body,'SRS')??'',
    box:all(body,'WGS84BoundingBox')[0]})).filter(type=>type.name);
  if(!types.length)throw new InspectionError('invalid','The service offers no feature types');
  const chosen=layer?types.find(type=>type.name===layer):types[0];
  if(!chosen)throw new InspectionError('invalid',`The service has no feature type named ${layer}`);
  const lower=chosen.box?corner(one(chosen.box,'LowerCorner')):null,upper=chosen.box?corner(one(chosen.box,'UpperCorner')):null;
  return {layers:types.slice(0,200).map(type=>({name:type.name.slice(0,240),geometry:['POINT','LINE','AREA'],features:null,fields:[]})),
    crs:coordinateSystemIdentity(chosen.crs)??null,bounds:lower&&upper?[lower[0],lower[1],upper[0],upper[1]]:null,
    version:/<(?:[A-Za-z0-9]+:)?WFS_Capabilities[^>]*\bversion="([^"]+)"/u.exec(xml)?.[1]??null,title:one(all(xml,'ServiceIdentification')[0]??'','Title')??null};
}
