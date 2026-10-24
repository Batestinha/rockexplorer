import {describe,it,expect} from 'vitest';
import {explorerTree,orderedExplorerMedia,presentationForMedia,type ExplorerNode} from '../src/model.js';
import {geometryBounds,planTiles} from '../src/map/primitives.js';
const node=(id:string,path:ExplorerNode['path']):ExplorerNode=>({id,parentId:null,name:id,kind:'BOULDER',path,
  updatedAt:'2026-10-22T00:00:00Z',grade:null,mapTargetId:id,mediaTargetId:null,hasChildren:false,matched:true});
describe('shared exploration model',()=>{
  it('retains filtered ancestry without duplicating parents or counting context as matches',()=>{
    const path=[{id:'region',name:'Region',kind:'REGION'},{id:'area',name:'Area',kind:'AREA'}];
    const tree=explorerTree(['a','b'].map(id=>node(id,[...path,{id,name:id,kind:'BOULDER'}])));
    expect(tree).toHaveLength(1);expect(tree[0]?.record).toBeUndefined();
    expect(tree[0]?.children[0]?.children.map(child=>child.record?.id)).toEqual(['a','b']);
  });
  it('bounds malformed ancestry instead of building recursive trees',()=>{
    const tree=explorerTree([node('a',[{id:'a',name:'a',kind:'REGION'},{id:'a',name:'a',kind:'REGION'}])]);
    expect(tree[0]?.children).toEqual([]);
  });
  it('prioritizes topos without losing original photographs',()=>{
    const base={status:'READY' as const,sha256:'a'.repeat(64),revisionId:null,attribution:'Source'};
    const photo={...base,id:'photo',kind:'PHOTO' as const},topo={...base,id:'topo',kind:'TOPO' as const};
    expect(orderedExplorerMedia([photo,topo])).toEqual([topo,photo]);
  });
  it('rejects a legend from another drawing revision or rendered image',()=>{
    const id='118fd3dd-7f55-7c33-b2c7-66c6f7f14d2b',sha256='a'.repeat(64);
    const media={id,kind:'TOPO' as const,status:'READY' as const,sha256,revisionId:id,attribution:''};
    const legend={schemaVersion:1,photoId:id,documentId:id,revisionId:id,sha256,routes:[]};
    expect(presentationForMedia(media,legend)).toEqual(legend);
    expect(presentationForMedia(media,{...legend,sha256:'b'.repeat(64)})).toBeUndefined();
    expect(presentationForMedia({...media,revisionId:null},legend)).toBeUndefined();
  });
  it('shares explicit photo order between topographs and originals',()=>{
    const base={status:'READY' as const,sha256:'a'.repeat(64),revisionId:null,attribution:''};
    const media=[{...base,id:'p1',kind:'PHOTO' as const},{...base,id:'t1',kind:'TOPO' as const},
      {...base,id:'p2',kind:'PHOTO' as const},{...base,id:'t2',kind:'TOPO' as const}];
    expect(orderedExplorerMedia(media,['p2','t2','p1','t1']).map(m=>m.id)).toEqual(['t2','t1','p2','p1']);
  });
  it('keeps unlocated items out of map bounds and bounds tile enumeration',()=>{
    expect(geometryBounds(null)).toBeNull();
    expect(geometryBounds({type:'Point',coordinates:[-8,40]})).toEqual([-8,40,-8,40]);
    expect(()=>planTiles([-10,35,-5,43],6,22,10)).toThrow('smaller area');
    expect(()=>planTiles([-10,35,-5,43],0,Infinity)).toThrow('zoom range');
  });
});
