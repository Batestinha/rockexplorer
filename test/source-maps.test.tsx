import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {SourceMaps,sourceMapViews} from '../src/SourceMaps.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';
import {orderedExplorerMedia,presentationForMedia} from '../src/model.js';
import type {ClimbingRecord} from '../src/climbing/model.js';
type MediaReference=ClimbingRecord['media'][number];

const reference=(id:string,mapId:string,role:'FIGURE'|'PAGE',order:number,page=12):MediaReference=>({id,kind:'SOURCE_MAP',assetId:id,revision:1,
  problemIds:[],provider:'CATALOG',versionId:null,sha256:id.padEnd(64,'0'),byteSize:10,mimeType:'image/jpeg',status:'READY',
  attribution:`Guide, p. ${page} (original guide map)`,source:{sourceId:'11111111-1111-4111-8111-111111111111',
    sourceDocumentId:'22222222-2222-4222-8222-222222222222',mapId,page,role,crop:role==='FIGURE'?[0.1,0.1,0.5,0.5]:null,order}});
const url=(media:MediaReference)=>`/v1/explorer/media/${media.sha256}`;

describe('original guide maps on a place\'s Overview',()=>{
  it('shows each map once: its figure when cropped, its page otherwise, in delivered order',()=>{
    const media=[reference('c','map-b','PAGE',1,14),reference('a','map-a','PAGE',0),reference('b','map-a','FIGURE',0),
      // A figure without its page, a photo and a topo are not guide maps to show.
      reference('d','map-x','FIGURE',2),{...reference('e','photo','PAGE',0),kind:'PHOTO' as const,source:undefined}];
    const views=sourceMapViews(media,url);
    expect(views.map(view=>[view.mapId,view.cropped,view.shownUrl,view.pageUrl])).toEqual([
      ['map-a',true,url(media[2]!),url(media[1]!)],['map-b',false,url(media[0]!),url(media[0]!)]]);
    expect(views[1]).toMatchObject({pageNumber:14,citation:'Guide, p. 14 (original guide map)'});
  });
  it('renders the figure with its citation and a named full-page control, and nothing without maps',()=>{
    const views=sourceMapViews([reference('a','map-a','PAGE',0),reference('b','map-a','FIGURE',0),reference('c','map-b','PAGE',1,14)],url);
    const html=renderToStaticMarkup(<SourceMaps maps={views}/>);
    expect(html).toContain('Original guide maps');
    expect(html).toContain('Guide, p. 12 (original guide map)');
    expect(html).toContain(`src="${url(reference('b','map-a','FIGURE',0))}"`);
    // The cropped map offers the full page; a map that fills its page offers the large viewer.
    expect(html.match(/<button[^>]*>.*?<\/button>/gu)?.map(button=>button.replace(/<[^>]+>/gu,'')).filter(Boolean)).toEqual(['Full page','Open large viewer']);
    expect(html.match(/<button [^>]*aria-label="Open large viewer: /gu)).toHaveLength(2);
    expect(renderToStaticMarkup(<SourceMaps maps={[]}/>)).toBe('');
  });
  it('falls back to the page number for a caption and speaks Portuguese',()=>{
    const [view]=sourceMapViews([{...reference('a','map-a','PAGE',0,7),attribution:undefined}],url);
    const html=renderToStaticMarkup(<ExplorerProvider t={key=>portuguese[key]??key} locale="pt-PT"><SourceMaps maps={[view!]}/></ExplorerProvider>);
    expect(html).toContain('Mapas originais do guia');
    expect(html).toContain('Página 7');
    expect(html).toContain('Abrir em tamanho grande');
    for(const key of ['Full page','Open large viewer','Original guide maps','Page {page}'])expect(portuguese[key]).toBeTruthy();
  });
  it('opens a joined drawing and each of three full originals, including a fourth directly assigned map',()=>{
    const originals=[3,4,5].map(n=>reference('p'+n,'joined','PAGE',3,n));
    const figure=reference('spread','joined','FIGURE',3,3);figure.source!.joinedPages=[3,4,5];figure.source!.crop=null;
    const input=[0,1,2].map(n=>reference('m'+n,'map'+n,'PAGE',n,n+10)).concat(originals,figure);
    const views=sourceMapViews(input,url);expect(views.map(v=>v.mapId)).toEqual(['map0','map1','map2','joined']);
    expect(views[3]!.shownUrl).toBe(url(figure));expect(views[3]!.originals.map(p=>p.url)).toEqual(originals.map(url));
    const html=renderToStaticMarkup(<SourceMaps maps={views}/>);for(const page of [3,4,5])expect(html).toContain('Page '+page);
    expect(sourceMapViews(input.filter(m=>m!==originals[1]),url)).toHaveLength(3);
  });
  it('passes explorer media with guide maps through the shared media helpers',()=>{
    const map={id:'m',kind:'SOURCE_MAP' as const,status:'READY' as const,sha256:'a'.repeat(64),revisionId:null,attribution:'Guide, p. 3'};
    const topo={...map,id:'t',kind:'TOPO' as const};
    expect(orderedExplorerMedia([map,topo]).map(item=>item.id)).toEqual(['t','m']);
    expect(presentationForMedia(map,{documentId:'m',revisionId:null,sha256:'a'.repeat(64),routes:[]})).toBeUndefined();
  });
  it('takes a guide drawing as explorer media: after topos, never a topo presentation (2.8.6)',()=>{
    const drawing={id:'d',kind:'GUIDE_DRAWING' as const,status:'READY' as const,sha256:'c'.repeat(64),revisionId:null,attribution:'Guide, p. 7'};
    const topo={...drawing,id:'t',kind:'TOPO' as const};
    expect(orderedExplorerMedia([drawing,topo]).map(item=>item.id)).toEqual(['t','d']);
    expect(presentationForMedia(drawing,{documentId:'d',revisionId:null,sha256:'c'.repeat(64),routes:[]})).toBeUndefined();
  });
});
