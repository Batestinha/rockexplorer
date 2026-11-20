import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {RecordDetails} from '../src/RecordDetails.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {recordSections} from '../src/climbing/record-sections.js';

// The user, 2026-11-20 (via e7): a climb whose guide gives only a drawn topo is delivered; both apps show the drawing as the
// guide's original illustration, read-only, until a real photo topo replaces it (a2's definition: kind GUIDE_DRAWING).
const SOURCE='10000000-0000-4000-8000-000000000001',DOCUMENT='10000000-0000-4000-8000-000000000002';
const base=(id:string,kind:ClimbingRecord['kind'],parentId:string|null,extra:Record<string,unknown>={})=>({id,revision:1,kind,parentId,name:id,description:'',
  visibility:'PUBLIC',stage:'DEVELOPMENT_ADVANCED',generated:false,spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
  sources:[{sourceId:SOURCE,subjectId:id,title:'Escalada em Sintra'}],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null,...extra});
const drawing=(id:string,problemIds:string[],extra:Record<string,unknown>={})=>({id,kind:'GUIDE_DRAWING',assetId:id,revision:1,problemIds,provider:'CATALOG',
  sha256:'b'.repeat(64),byteSize:1000,mimeType:'image/jpeg',status:'READY',
  source:{sourceId:SOURCE,sourceDocumentId:DOCUMENT,mapId:'fig-12',page:40,printedPage:38,role:'FIGURE',crop:[0.1,0.1,0.5,0.5],order:0},...extra});
const parse=(value:unknown)=>ClimbingRecordSchema.safeParse(value);

describe('guide drawings in the model',()=>{
  it('a rock, a sector or a climb holds a drawing that names its source page and the climbs it shows',()=>{
    for(const kind of ['BOULDER','CLIFF','SECTOR','PROBLEM'] as const)expect(parse(base('x',kind,null,{media:[drawing('d',['c'])]})).success).toBe(true);
    expect(parse(base('x','AREA',null,{media:[drawing('d',['c'])]})).success).toBe(false);
  });
  it('a drawing always lists a climb, comes from the catalog and is never a topo base',()=>{
    expect(parse(base('x','BOULDER',null,{media:[drawing('d',[])]})).success).toBe(false);
    expect(parse(base('x','BOULDER',null,{media:[drawing('d',['c'],{provider:'ROCKDEV'})]})).success).toBe(false);
    expect(parse(base('x','BOULDER',null,{media:[drawing('d',['c'],{source:undefined})]})).success).toBe(false);
    expect(parse(base('x','BOULDER',null,{media:[{...drawing('d',['c']),kind:'PHOTO'}]})).success).toBe(false);
  });
});

function views(records:Record<string,unknown>[]){
  const index=new ClimbingExplorerIndex(records.map(r=>({record:ClimbingRecordSchema.parse(r),updatedAt:'2026-11-20T00:00:00.000Z'})),new Map(),'1');
  return (id:string)=>index.item(id)!.view!;
}
const html=(view:ReturnType<ReturnType<typeof views>>,section?:string)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="pt-PT">
  <RecordDetails view={view} section={section} imageUrl={m=>'/media/'+m.sha256}/></ExplorerProvider>);

describe('guide drawings in both apps\' panels',()=>{
  it('a rock\'s drawing opens its Topos: "Croqui do guia · <guide>, p. N", its climbs listed, nothing to edit',()=>{
    const view=views([base('s','SECTOR',null),base('rock','BOULDER','s',{media:[drawing('d',['one'])]}),base('one','PROBLEM','rock',{printedLabel:'7'})]);
    expect(recordSections(view('rock'))[0]).toEqual({key:'climbing',label:'Topos'});
    const out=html(view('rock'));
    expect(out).toContain('Croqui do guia · Escalada em Sintra, p. 38');expect(out).toContain('>one<');
    expect(out).not.toContain('Ainda sem croqui');
    expect(out).not.toMatch(/Editar|Desenhar|Substituir/u);
  });
  it('a drawing on the sector spanning rocks shows on each rock and climb it lists',()=>{
    const view=views([base('s','SECTOR',null,{media:[drawing('d',['one','two'])]}),base('rock','BOULDER','s'),base('one','PROBLEM','rock'),
      base('other','BOULDER','s'),base('two','PROBLEM','other'),base('third','BOULDER','s')]);
    expect(view('rock').media.map(m=>m.id)).toContain('d');expect(view('one').media.map(m=>m.id)).toContain('d');
    expect(view('third').media.map(m=>m.id)).not.toContain('d');
    expect(html(view('one'))).toContain('Croqui do guia');
  });
  it('a photo topo of a climb supersedes the drawing for that climb; the drawing goes when it covers none',()=>{
    const photo={id:'photo',kind:'PHOTO',assetId:'photo',status:'READY',revision:1,problemIds:['one'],sha256:'c'.repeat(64),mimeType:'image/jpeg'};
    const both=views([base('s','SECTOR',null),base('rock','BOULDER','s',{media:[drawing('d',['one','two']),photo]}),base('one','PROBLEM','rock'),base('two','PROBLEM','rock')]);
    const out=html(both('rock'));
    expect(out).toContain('Croqui do guia');
    const card=out.slice(out.indexOf('Croqui do guia'));
    expect(card).toContain('>two<');expect(card).not.toContain('>one<');
    const covered=views([base('s','SECTOR',null),base('rock','BOULDER','s',{media:[drawing('d',['one']),photo]}),base('one','PROBLEM','rock')]);
    expect(html(covered('rock'))).not.toContain('Croqui do guia');
  });
});
