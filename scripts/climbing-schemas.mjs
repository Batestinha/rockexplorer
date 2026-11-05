import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {zodToJsonSchema} from 'zod-to-json-schema';
import {ServedByParkingClaimSchema,ApproachClaimSchema,SourceCharacteristicClaimSchema} from '../dist/climbing/source-claims.js';
import {CHARACTERISTIC_REGISTRY_DOCUMENT} from '../dist/climbing/characteristics.js';

const directory=new URL('../schemas/climbing/',import.meta.url),check=process.argv.includes('--check');
if(!check)await mkdir(directory,{recursive:true});
const definitions={served_by_parking:ServedByParkingClaimSchema,approach_route:ApproachClaimSchema,characteristic:SourceCharacteristicClaimSchema};
const hashes={};
for(const [field,definition] of Object.entries(definitions)){
  const schema=zodToJsonSchema(definition,{$refStrategy:'none',target:'jsonSchema7'});
  schema.$id=`https://contracts.topomare.invalid/rockexplorer/source/${field}.schema.json`;
  // JSON Schema equivalents of cross-field refinements in the owning Zod model.
  if(field==='approach_route'){
    schema.allOf=[{if:{properties:{line:{type:'object'}}},then:{properties:{lineOrigin:{const:'linked-map'}}},else:{properties:{lineOrigin:{type:'null'}}}}];
    schema.anyOf=[{properties:{line:{type:'object'}}},{properties:{directions:{type:'string',minLength:1,pattern:'\\S'}}}];
  }
  if(field==='characteristic')for(const branch of schema.anyOf??[]){
    if(branch.properties?.key?.const==='TIDE_DEPENDENT')branch.properties.value.dependencies={
      maximumUsableHeightMetres:['referenceStation','datum'],referenceStation:['maximumUsableHeightMetres','datum'],datum:['maximumUsableHeightMetres','referenceStation']};
  }
  const body=JSON.stringify(schema,null,2)+'\n',name=`rockexplorer.${field}.schema.json`;
  hashes[name]=createHash('sha256').update(body).digest('hex');
  if(check){if(await readFile(new URL(name,directory),'utf8')!==body)throw Error('Generated climbing schema is stale: '+name);}
  else await writeFile(new URL(name,directory),body);
}
const registry=JSON.stringify(CHARACTERISTIC_REGISTRY_DOCUMENT,null,2)+'\n';
const registryName='rockexplorer.characteristics.json';hashes[registryName]=createHash('sha256').update(registry).digest('hex');
const manifest=JSON.stringify({owner:'Batestinha/rockexplorer',generator:'scripts/climbing-schemas.mjs',files:hashes},null,2)+'\n';
for(const [name,body] of [[registryName,registry],['manifest.json',manifest]]){
  if(check){if(await readFile(new URL(name,directory),'utf8')!==body)throw Error('Generated climbing metadata is stale: '+name);}
  else await writeFile(new URL(name,directory),body);
}
console.info(`${check?'Verified':'Generated'} climbing schemas in ${fileURLToPath(directory)}`);
