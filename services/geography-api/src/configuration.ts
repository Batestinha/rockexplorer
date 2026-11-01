import {z} from 'zod';
import {GeographyProfileSchema,RockdevNationalMapCatalogSchema} from '@topomare/geography-contracts';
import type {DatabasePool} from './database.js';
export const ConfigurationSchema=z.object({schemaVersion:z.literal(1),id:z.string().regex(/^[a-z0-9._-]{1,120}$/u),revision:z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/u),
  geography:GeographyProfileSchema,national:RockdevNationalMapCatalogSchema}).strict();
export type Configuration= z.infer<typeof ConfigurationSchema>;
export async function configuration(pool:DatabasePool){
  const row=(await pool.query('SELECT c.body FROM rockexplorer.active_configuration a JOIN rockexplorer.dataset_configuration c USING(id,revision) WHERE a.singleton')).rows[0];
  if(!row)throw Error('geography_configuration_missing');return ConfigurationSchema.parse(row.body);
}
