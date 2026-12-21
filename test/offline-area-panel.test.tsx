import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it,vi} from 'vitest';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {OfflineAreaPanel} from '../src/OfflineAreaPanel.js';
const area=(estimate?:string)=>({scope:{value:'VIEW',options:[{value:'VIEW',label:'Current map area'},{value:'PLACE',label:'Arrábida'}],onChange:vi.fn()},detail:{value:15,options:[12,14,15,16],onChange:vi.fn()},
  includes:[{key:'photos',label:'Include photos',checked:true,onChange:vi.fn()}],progress:40,onEstimate:vi.fn(),onDownload:vi.fn(),...(estimate?{estimate}:{})});
const panel=(extra:Partial<Parameters<typeof OfflineAreaPanel>[0]>={},locale='en-GB')=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale={locale}><OfflineAreaPanel area={area()} busy={false}
  packs={[{id:'1',name:'Sintra',complete:true,savedAt:'2026-11-04T01:00:00Z',done:10,total:10},{id:'2',name:'Arrábida',complete:false,savedAt:'2026-11-04T02:00:00Z',done:3,total:9}]} canResume onResume={vi.fn()} onDelete={vi.fn()} {...extra}/></ExplorerProvider>);
describe('offline area panel',()=>{
  it('offers scope, detail, includes, actions and the saved areas with resume for incomplete ones',()=>{
    const html=panel({area:area('120 files · ~9.6 MB')});
    for(const text of ['Current map area','Map detail 15','Include photos','Estimate size','Download / resume','120 files','Sintra','Arrábida','incomplete 3/9','Resume','Delete download Arrábida'])expect(html).toContain(text);
    expect(panel({packs:[]})).toContain('No saved areas yet.');
    expect(panel({busy:true})).toContain('data-ui="progress"');
    const locked=panel({area:undefined});expect(locked).toContain('Sintra');expect(locked).not.toContain('Estimate size');
  });
  it('speaks Portuguese through the shared table',()=>{
    const html=panel({},'pt-PT');
    for(const text of ['Área a transferir','Detalhe do mapa 15','Estimar tamanho','Transferir / retomar','Áreas guardadas','Retomar','incompleta 3/9'])expect(html).toContain(text);
  });
});
