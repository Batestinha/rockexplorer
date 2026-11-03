import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {basename,join} from 'node:path';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {PMTiles} from 'pmtiles';

export type MapWaterSource={archiveUrl:string;archiveByteSize:number;archiveSha256:string;minimumZoom:number;maximumZoom:number};
const SIZE=256;

/** SVG paths for a vector tile's water polygons, in the 256 px space of tile z/x/y.
 * A tile from a coarser zoom is scaled up and shifted, as the map does when it overzooms. */
export function mapWaterPaths(tile:ArrayBuffer|Uint8Array,tileZoom:number,z:number,x:number,y:number):string[]{
  const layer=new VectorTile(new Pbf(tile instanceof Uint8Array?tile:new Uint8Array(tile))).layers.water;
  if(!layer)return [];
  const levels=z-tileZoom,scale=2**levels,left=(x-(x>>levels)*scale)*SIZE,top=(y-(y>>levels)*scale)*SIZE,unit=SIZE*scale/layer.extent;
  const paths:string[]=[];
  for(let i=0;i<layer.length;i++){
    const feature=layer.feature(i);if(feature.type!==3)continue;
    let d='';for(const ring of feature.loadGeometry())d+='M'+ring.map(p=>`${(p.x*unit-left).toFixed(1)} ${(p.y*unit-top).toFixed(1)}`).join('L')+'Z';
    if(d)paths.push(d);
  }
  return paths;
}

/** Reads the water the basemap itself draws, so imagery can stop exactly where the map's water starts. */
export class MapWaterReader {
  private readonly archives:{source:MapWaterSource;archive:PMTiles}[];
  constructor(sources:readonly MapWaterSource[],root:string){
    this.archives=sources.map(source=>{
      const file=basename(new URL(source.archiveUrl).pathname);
      if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.pmtiles$/u.test(file))throw new Error('invalid_map_archive');
      const path=join(root,file),size=source.archiveByteSize;
      return {source,archive:new PMTiles({getKey:()=>source.archiveSha256,getBytes:async(offset,length)=>{
        if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<1||length>8*1024*1024||offset+length>size)throw new Error('invalid_map_range');
        const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
        try{const data=Buffer.alloc(length);if((await handle.read(data,0,length,offset)).bytesRead!==length)throw new Error('short_map_read');return {data:data.buffer.slice(data.byteOffset,data.byteOffset+length)};}
        finally{await handle.close();}
      }})};
    });
  }
  async paths(z:number,x:number,y:number):Promise<string[]>{
    const found=await Promise.all(this.archives.map(async({source,archive})=>{
      if(z<source.minimumZoom)return [];
      const tileZoom=Math.min(z,source.maximumZoom),levels=z-tileZoom;
      const tile=await archive.getZxy(tileZoom,x>>levels,y>>levels);
      return tile?mapWaterPaths(tile.data,tileZoom,z,x,y):[];
    }));
    return found.flat();
  }
}
