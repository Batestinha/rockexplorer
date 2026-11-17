import {describe,expect,it} from 'vitest';
import {sourceCredits} from '../src/source-credits.js';

const guide={sourceId:'guide',subjectId:'route',title:'Cabo da Roca',kind:'file'};
const item=(provenance:Record<string,unknown>,source='CLIMBING_INGEST')=>({source,provenance});
describe('source attribution',()=>{
  it('credits the guidebook carried by current owner references',()=>{
    expect(sourceCredits(item({sources:[guide]}))).toEqual([{label:'Cabo da Roca'}]);
  });
  it('credits a RockDev creation and preserves both credits for an edited import',()=>{
    expect(sourceCredits(item({sources:[],createdByHuman:true},'ROCKEXPLORER'))).toEqual([{label:'RockDev'}]);
    expect(sourceCredits(item({sources:[guide],humanEdited:true}))).toEqual([{label:'Cabo da Roca'},{label:'RockDev'}]);
  });
  it('does not infer a human edit from the importer, owner, revision or RockDev import alias',()=>{
    expect(sourceCredits(item({sources:[guide],humanEdited:false,revision:20,aliases:['rockdev:import:route']},'ROCKDEV')))
      .toEqual([{label:'Cabo da Roca'}]);
    expect(sourceCredits(item({sources:[],generated:true},'ROCKEXPLORER'))).toEqual([]);
    expect(sourceCredits(item({owner:'ROCKEXPLORER',sources:[],createdByHuman:false,humanEdited:false},'ROCKDEV'))).toEqual([]);
  });
  it('keeps multiple guides, deduplicates repeated subject references and supports retained downloads',()=>{
    expect(sourceCredits(item({sources:[guide,{...guide,subjectId:'cliff'},{...guide,sourceId:'second',title:'Sintra'}]})))
      .toEqual([{label:'Cabo da Roca'},{label:'Sintra'}]);
    expect(sourceCredits(item({documents:[{title:'Mito.pdf',guide:'Sintra Boulder Guide'}],humanEdited:true})))
      .toEqual([{label:'Sintra Boulder Guide · Mito.pdf'},{label:'RockDev'}]);
  });
  it('does not invent a missing book title or expose an unsafe source link',()=>{
    expect(sourceCredits(item({sources:[{sourceId:'unknown',subjectId:'route'}]}),label=>'Translated '+label))
      .toEqual([{label:'Translated Source document'}]);
    expect(sourceCredits(item({sources:[{...guide,url:'javascript:alert(1)'}]}))).toEqual([{label:'Cabo da Roca'}]);
    expect(sourceCredits(item({sources:[{...guide,url:'https://example.test/guide'}]})))
      .toEqual([{label:'Cabo da Roca',url:'https://example.test/guide'}]);
  });
});
