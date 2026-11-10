import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {TopoViewer} from '../src/TopoViewer.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';

const presentation={documentId:'d',revisionId:'r',sha256:'a'.repeat(64),routes:[
  {problemId:'karma',number:2,name:'Karma da Serra',color:'#f00',grade:'7C',labelDrawn:true,points:[]},
  {problemId:'travesseiro',number:1,name:'Travesseiro',color:'#0f0',grade:'7A',labelDrawn:true,points:[]}]} as never;
const names=(html:string)=>[...html.matchAll(/data-problem-id="([^"]+)"/gu)].map(m=>m[1]);

describe('a topo lists each variant right after its main problem (Karma da Serra, 11-10)',()=>{
  it('places an undrawn variant after its main route and says it has no line of its own',()=>{
    const problems=[{id:'karma',name:'Karma da Serra'},{id:'travesseiro',name:'Travesseiro'},
      {id:'stand',name:'Karma da Serra (stand start)',grade:'7A+',variantOfId:'karma'},{id:'other',name:'Elsewhere'}];
    const html=renderToStaticMarkup(<TopoViewer url="/x.png" alt="topo" presentation={presentation} problems={problems}/>);
    expect(names(html)).toEqual(['travesseiro','karma','stand','other']);
    const stand=html.slice(html.indexOf('data-problem-id="stand"'));
    expect(stand.slice(0,stand.indexOf('</section>'))).toMatch(/Variant[\s\S]*No line of its own/u);
    expect(html.match(/No line of its own/gu)).toHaveLength(1);
  });
  it('leaves lists without variants as they were, and keeps a variant whose main is elsewhere in place',()=>{
    const plain=renderToStaticMarkup(<TopoViewer url="/x.png" alt="topo" presentation={presentation} problems={[{id:'karma',name:'K'},{id:'x',name:'X'}]}/>);
    expect(names(plain)).toEqual(['travesseiro','karma','x']);
    const orphan=renderToStaticMarkup(<TopoViewer url="/x.png" alt="topo" presentation={presentation} problems={[{id:'v',name:'V',variantOfId:'missing'}]}/>);
    expect(names(orphan)).toEqual(['travesseiro','karma','v']);expect(orphan).not.toContain('No line of its own');
  });
  it('speaks Portuguese',()=>{
    const html=renderToStaticMarkup(<ExplorerProvider t={k=>portuguese[k]??k} locale="pt-PT"><TopoViewer url="/x.png" alt="t" presentation={presentation}
      problems={[{id:'stand',name:'S',variantOfId:'karma'}]}/></ExplorerProvider>);
    expect(html).toContain('Variante');expect(html).toContain('Sem linha própria');
  });
});
