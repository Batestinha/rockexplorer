import {describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {ClimbingStore} from '../src/store.js';
import {preparedDelivery} from '../../../test/fixtures/climb-delivery.js';

describe('source assessments stay behind the authenticated signed climb ledger',()=>{
  it('ordinary generic direct contribution and legacy batch projection reject a new assertion before entering mutable work',async()=>{
    const payload=preparedDelivery(),root=payload.records.at(-1)!,sector=payload.records.find(r=>r.id==='sector')!;
    const source={sourceDocumentId:payload.sourceDocumentId,sourceSha256:payload.sourceSha256,
      scopeSha256:'b'.repeat(64),questionKey:'c'.repeat(64),originalsSha256:'d'.repeat(64),
      evidenceIds:[root.evidenceIds[0]!],sectorId:sector.id};
    root.fields.climb!.processing=[{key:'source-assessment',element:'location',status:'PENDING',reason:'Current question awaiting review',sourceAssessment:source}];
    sector.fields.container!.guideMaps={status:'PENDING',reason:'Current originals awaiting map reading',source};
    const mutate=vi.fn(),sourceSnapshot=vi.fn();
    const store=Object.assign(Object.create(ClimbingStore.prototype),{mutate,sourceSnapshot}) as ClimbingStore;
    const actor={id:'fixture-editor',decisionId:'fixture-decision'};
    for(const record of [root,sector]){
      const contribution={key:'rockdev:'+record.id,revision:1,withdrawn:false,fields:record.fields,claimIds:record.evidenceIds};
      await expect(store.contribution(actor,randomUUID(),record.id,contribution)).rejects.toThrow(/signed climb delivery/);
      await expect(store.projectSources({} as never,actor,randomUUID(),[{id:record.id,aliases:[],contribution}])).rejects.toThrow(/signed climb delivery/);
    }
    expect(mutate).not.toHaveBeenCalled();expect(sourceSnapshot).not.toHaveBeenCalled();
  });
});
