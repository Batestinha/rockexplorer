import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {describe,it,expect} from 'vitest';
import {repairSourceAccess} from '../src/repair-source-access.js';
import {repairSourceIntegrity} from '../src/repair-source-integrity.js';
import {LegacyReplayRetired} from '../src/legacy-replay.js';

describe('delivery rules 5 retire owner replays of the raw-fact intake',()=>{
  it('refuses to replay legacy access or integrity before touching the database',async()=>{
    const pool={connect:()=>{throw Error('no database access expected');}} as unknown as Pool;
    await expect(repairSourceAccess(pool,randomUUID())).rejects.toBeInstanceOf(LegacyReplayRetired);
    await expect(repairSourceIntegrity(pool,randomUUID())).rejects.toBeInstanceOf(LegacyReplayRetired);
  });
});
