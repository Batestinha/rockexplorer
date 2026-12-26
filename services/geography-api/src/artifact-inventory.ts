import type {DatabasePool} from './database.js';
export type GeographicArtifact={kind:'ARCHIVE'|'GLOBAL_ARCHIVE'|'ARTIFACT'|'NAVIGATION'|'CATALOGUE_SOURCE';key:string;sha256:string;byteSize:number};
/** Call only after producer verification. Stable retained addresses never change bytes. */
export async function recordGeographicArtifact(db:Pick<DatabasePool,'query'>,artifact:GeographicArtifact){
  await db.query('INSERT INTO rockexplorer.artifact_inventory(kind,key,sha256,byte_size) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[artifact.kind,artifact.key,artifact.sha256,artifact.byteSize]);
  const prior=(await db.query('SELECT sha256,byte_size FROM rockexplorer.artifact_inventory WHERE kind=$1 AND key=$2',[artifact.kind,artifact.key])).rows[0];
  if(!prior||prior.sha256!==artifact.sha256||Number(prior.byte_size)!==artifact.byteSize)throw Error('Retained geographic address changed');
}
