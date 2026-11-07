import {it,expect} from 'vitest';
import {ProviderCredentialsSchema} from '../src/provider-auth.js';
const rockdb={client:'rockdb',sha256:'b'.repeat(64),permissions:['read']};
const rockdev={client:'rockdev',sha256:'d'.repeat(64),permissions:['read','appearance.write','datasets.manage']};
const climbing={client:'climbing',sha256:'c'.repeat(64),permissions:['read']};
it('rejects shared capabilities and a consumer credential with publisher powers',()=>{
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev]).success).toBe(true);
  expect(ProviderCredentialsSchema.safeParse([rockdb,{...rockdev,sha256:rockdb.sha256}]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([{...rockdb,permissions:['read','publication.write']},rockdev]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([rockdb,{...rockdev,permissions:['read','read']}]).success).toBe(false);
});
it('gives the climbing owner its own read-only identity for the approach network',()=>{
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev,climbing]).success).toBe(true);
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev,{...climbing,permissions:['read','appearance.write']}]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev,{...climbing,permissions:['publication.write']}]).success).toBe(false);
  expect(ProviderCredentialsSchema.safeParse([rockdb,rockdev,{...climbing,sha256:rockdev.sha256}]).success).toBe(false);
});
