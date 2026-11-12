import {describe,expect,it} from 'vitest';
import {reloadFailedTiles} from '../src/map/tile-reload.js';

const tile=(state:string,x:number)=>({state,tileID:{canonical:{z:11,x,y:787}}});
function map(manager:Record<string,unknown>,key:'tileManagers'|'sourceCaches'='tileManagers'){
  let repaints=0;return {map:{style:{[key]:{imagery:manager}},triggerRepaint(){repaints++;}} as never,repaints:()=>repaints};
}
describe('reloading failed map tiles',()=>{
  it('reloads only errored tiles, as loading, in MapLibre 5 tile managers',()=>{
    const tiles={a:tile('errored',969),b:tile('loaded',970),c:tile('errored',971),d:tile('reloading',972)},calls:string[]=[];
    const m=map({_inViewTiles:{getAllIds:()=>Object.keys(tiles),getTileById:(id:string)=>tiles[id as keyof typeof tiles]},
      _reloadTile(id:string,state:string){calls.push(`${id}:${state}:${tiles[id as keyof typeof tiles].state}`);}});
    expect(reloadFailedTiles(m.map,'imagery')).toBe(2);
    expect(calls).toEqual(['a:loading:loading','c:loading:loading']);
    expect([tiles.b.state,tiles.d.state]).toEqual(['loaded','reloading']);expect(m.repaints()).toBe(1);
  });
  it('limits a retry to the named tiles and supports earlier tile records',()=>{
    const tiles={a:tile('errored',969),c:tile('errored',971)},calls:string[]=[];
    const m=map({_tiles:tiles,_reloadTile(id:string){calls.push(id);}},'sourceCaches');
    expect(reloadFailedTiles(m.map,'imagery',[{z:11,x:971,y:787}])).toBe(1);
    expect(calls).toEqual(['c']);expect(tiles.a.state).toBe('errored');
  });
  it('does nothing, rather than reloading a whole source, when the tile manager is unknown',()=>{
    expect(reloadFailedTiles({style:{}} as never,'imagery')).toBe(0);
    expect(reloadFailedTiles({style:{tileManagers:{imagery:{_inViewTiles:{getAllIds:()=>[],getTileById:()=>undefined}}}}} as never,'imagery')).toBe(0);
  });
  it('keeps a tile errored when its reload cannot start',()=>{
    const tiles={a:tile('errored',969)};
    const m=map({_tiles:tiles,_reloadTile(){throw Error('gone');}});
    expect(reloadFailedTiles(m.map,'imagery')).toBe(0);expect(tiles.a.state).toBe('errored');
  });
});
