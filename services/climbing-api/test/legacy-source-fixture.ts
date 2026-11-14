import type {PoolClient} from 'pg';
import type {ReviewedFactsEnvelope} from '../../../src/climbing/spatial-observations.js';
import {ClimbingStore,type CoreActor} from '../src/store.js';
import {sourceProjectionHeads} from '../src/source-projection-input.js';
import {planSourceProjection} from '../src/source-projection.js';

/** Seed pre-cutover history for migration/operator tests. Never a live intake. */
export class LegacySourceFixture{
  constructor(private readonly store:ClimbingStore){}
  async project(client:PoolClient,input:{payload:ReviewedFactsEnvelope;subjects:string[];actor:CoreActor}){
    const heads=await sourceProjectionHeads(client),snapshot=await this.store.sourceSnapshot(client);
    await this.store.projectSources(client,input.actor,input.payload.idempotencyKey,
      planSourceProjection(heads,snapshot.states,snapshot.aliases),snapshot);
  }
}
