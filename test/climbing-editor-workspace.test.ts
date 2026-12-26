import {describe,it,expect,vi} from 'vitest';
import {ClimbingRecordSchema,type ClimbingRecord} from '../src/climbing/model.js';
import {ClimbingExplorerIndex} from '../src/climbing/explorer.js';
import {ClimbingEditorPlacesIndex,ClimbingEditorWorkspacePageSchema,ClimbingEditorWorkspaceManifestSchema,editorWorkspacePages,editorWorkspaceFromPages,
  type EditorWorkspace} from '../src/climbing/editor-places.js';
import {ClimbingClient} from '../src/climbing/client.js';

function record(id:string,kind:ClimbingRecord['kind'],parentId:string|null=null):ClimbingRecord{
  return ClimbingRecordSchema.parse({id,kind,parentId,revision:4,name:id,description:'',visibility:'PUBLIC',stage:'SCOUTED',generated:false,
    spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
    sources:[],characteristics:[],media:[],establishment:[],grade:null,sectorIds:[],sectorId:null,parkingId:null,segmentIds:[],line:null});
}
function workspace(boulders:number,epoch='one'):EditorWorkspace{
  const rows=[record('region','REGION'),record('area','AREA','region'),record('sector','SECTOR','area')];
  for(let i=0;i<boulders;i++){rows.push(record('boulder-'+i,'BOULDER','sector'));rows.push(record('problem-'+i,'PROBLEM','boulder-'+i));}
  return new ClimbingEditorPlacesIndex(new ClimbingExplorerIndex(rows.map(row=>({record:row,updatedAt:'2026-12-26T00:00:00.000Z'})),new Map(),epoch)).workspace();
}
const TOKEN='11111111-1111-4111-8111-111111111111',NEWER='22222222-2222-4222-8222-222222222222',SCOPE='a'.repeat(32);
const manifestOf=(value:EditorWorkspace,token:string,pages:string[],scope=SCOPE)=>({schemaVersion:1,contract:'rockexplorer.editor-workspace-manifest.v1',token,scope,
  revision:value.revision,pages:pages.length,counts:{places:value.places.length,access:value.access.length,ropedClimbs:value.ropedClimbs.length,problems:value.problems.length},
  bytes:pages.reduce((sum,page)=>sum+Buffer.byteLength(page),0)});

describe('the editor workspace in pages',()=>{
  it('cuts the workspace into bounded pages that read back as the same workspace',()=>{
    const whole=workspace(12),pages=editorWorkspacePages(whole,TOKEN,6000);
    expect(pages.length).toBeGreaterThan(3);
    const largest=Math.max(...[...whole.places,...whole.problems].map(item=>Buffer.byteLength(JSON.stringify(item))+1));
    for(const page of pages)expect(Buffer.byteLength(page)).toBeLessThanOrEqual(6000+largest+400);
    const parsed=pages.map(page=>ClimbingEditorWorkspacePageSchema.parse(JSON.parse(page)));
    expect(parsed.map(page=>page.page)).toEqual(pages.map((_,index)=>index));
    const manifest=ClimbingEditorWorkspaceManifestSchema.parse(manifestOf(whole,TOKEN,pages));
    expect(editorWorkspaceFromPages(manifest,parsed)).toEqual(whole);
    // Pages of another snapshot, a missing page and a page out of order are all refused.
    expect(()=>editorWorkspaceFromPages(manifest,parsed.slice(1))).toThrow();
    expect(()=>editorWorkspaceFromPages(manifest,[...parsed].reverse())).toThrow();
    expect(()=>editorWorkspaceFromPages({...manifest,token:NEWER},parsed)).toThrow();
    expect(()=>editorWorkspaceFromPages({...manifest,counts:{...manifest.counts,problems:manifest.counts.problems+1}},parsed)).toThrow();
  });
  it('gives an empty workspace one empty page',()=>{
    const empty:EditorWorkspace={revision:'r',places:[],access:[],ropedClimbs:[],problems:[]},pages=editorWorkspacePages(empty,TOKEN);
    expect(pages).toHaveLength(1);
    expect(editorWorkspaceFromPages(ClimbingEditorWorkspaceManifestSchema.parse(manifestOf(empty,TOKEN,pages)),pages.map(page=>ClimbingEditorWorkspacePageSchema.parse(JSON.parse(page))))).toEqual(empty);
  });
});

/** An owner that answers the manifest and pages of whichever snapshot is current, and counts what it is asked. */
function owner(){
  const state={token:TOKEN,value:workspace(6),scope:SCOPE,asked:[] as string[],fail:undefined as undefined|((path:string)=>Response|undefined)};
  const pages=()=>editorWorkspacePages(state.value,state.token,5000);
  const transport=vi.fn<typeof fetch>(async input=>{
    const path=new URL(String(input)).pathname;state.asked.push(path);
    const refused=state.fail?.(path);if(refused)return refused;
    if(path==='/v1/climbing/editor/workspace/manifest')return Response.json(manifestOf(state.value,state.token,pages(),state.scope));
    const page=/^\/v1\/climbing\/editor\/workspace\/pages\/([0-9a-f-]+)\/(\d+)$/u.exec(path);
    if(page)return page[1]===state.token?new Response(pages()[Number(page[2])],{headers:{'content-type':'application/json'}}):
      new Response(JSON.stringify({error:'workspace_changed'}),{status:409,headers:{'content-type':'application/json','content-length':'29'}});
    if(path==='/v1/climbing/editor/workspace')return Response.json(state.value);
    return new Response('{}',{status:404,headers:{'content-type':'application/json'}});
  });
  return {state,transport,client:new ClimbingClient('https://climbing.internal','a'.repeat(43),transport)};
}
const pageReads=(asked:string[])=>asked.filter(path=>path.includes('/pages/')).length;

describe('reading the editor workspace',()=>{
  it('reads the pages once for every reader of one snapshot and only the manifest afterwards',async()=>{
    const {state,client}=owner(),expected=workspace(6);
    const [first,second]=await Promise.all([client.editorWorkspace('encoded'),client.editorWorkspace('other-person')]);
    expect(first).toEqual(expected);expect(second).toBe(first);
    const pages=pageReads(state.asked);expect(pages).toBeGreaterThan(1);
    state.asked.length=0;
    expect(await client.editorWorkspace('encoded')).toBe(first);
    expect(state.asked).toEqual(['/v1/climbing/editor/workspace/manifest']);
    // What readers share cannot be reordered or extended by one of them.
    expect(()=>first.places.sort()).toThrow();expect(()=>{(first as {revision:string}).revision='x';}).toThrow();
    client.forgetWorkspaces();
  });
  it('replaces a snapshot by its successor for the same audience and keeps another audience beside it',async()=>{
    const {state,client}=owner();
    const before=await client.editorWorkspace('encoded');
    state.token=NEWER;state.value=workspace(7,'two');state.asked.length=0;
    const after=await client.editorWorkspace('encoded');
    expect(after).not.toBe(before);expect(after.problems).toHaveLength(7);expect(pageReads(state.asked)).toBeGreaterThan(1);
    // Another audience's snapshot is kept alongside: going back and forth reads no page again.
    const other='33333333-3333-4333-8333-333333333333';
    state.token=other;state.scope='b'.repeat(32);state.value=workspace(2,'three');
    expect((await client.editorWorkspace('viewer')).problems).toHaveLength(2);
    state.asked.length=0;
    state.token=NEWER;state.scope=SCOPE;state.value=workspace(7,'two');
    expect(await client.editorWorkspace('encoded')).toBe(after);
    state.token=other;state.scope='b'.repeat(32);state.value=workspace(2,'three');
    expect((await client.editorWorkspace('viewer')).problems).toHaveLength(2);
    expect(pageReads(state.asked)).toBe(0);
    client.forgetWorkspaces();
  });
  it('starts again from the manifest when the snapshot is replaced between two pages',async()=>{
    const {state,client}=owner();let swapped=false;
    state.fail=path=>{
      if(!swapped&&path.endsWith('/pages/'+TOKEN+'/1')){swapped=true;state.token=NEWER;state.value=workspace(3,'two');}
      return undefined;
    };
    const result=await client.editorWorkspace('encoded');
    expect(result.revision).toBe('two');expect(result.problems).toHaveLength(3);
    expect(state.asked.filter(path=>path.endsWith('/manifest'))).toHaveLength(2);
    client.forgetWorkspaces();
  });
  it('reads the workspace whole from an owner that has no manifest yet',async()=>{
    const {state,client}=owner();
    state.fail=path=>path.includes('/workspace/')?new Response('{}',{status:404,headers:{'content-type':'application/json'}}):undefined;
    expect(await client.editorWorkspace('encoded')).toEqual(workspace(6));
    expect(await client.editorWorkspace('encoded')).toEqual(workspace(6));
    // The manifest is asked for once; for the next minute the whole answer is read directly.
    expect(state.asked).toEqual(['/v1/climbing/editor/workspace/manifest','/v1/climbing/editor/workspace','/v1/climbing/editor/workspace']);
  });
  it('does not keep a read that failed, and an owner that is down stays an error',async()=>{
    const {state,client}=owner();
    state.fail=path=>path.includes('/pages/')?new Response('{}',{status:500,headers:{'content-type':'application/json'}}):undefined;
    await expect(client.editorWorkspace('encoded')).rejects.toMatchObject({status:503,code:'climbing_unavailable'});
    state.fail=undefined;
    expect((await client.editorWorkspace('encoded')).problems).toHaveLength(6);
    client.forgetWorkspaces();
  });
});
