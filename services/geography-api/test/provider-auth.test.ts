import {it,expect} from 'vitest';
import {ProviderCredentialsSchema} from '../src/provider-auth.js';
const rockdb={client:'rockdb',sha256:'b'.repeat(64),permissions:['read']};
const rockdev={client:'rockdev',sha256:'d'.repeat(64),permissions:['read','appearance.write','datasets.manage']};
it('rejects shared capabilities and a consumer credential with publisher powers',()=>{
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev]).success).toBe(true);
  expect(ProviderCredentialsSchema.safeParse([rockdb,{...rockdev,sha256:rockdb.sha256}]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([{...rockdb,permissions:['read','publication.write']},rockdev]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([rockdb,{...rockdev,permissions:['read','read']}]).success).toBe(false);
});
