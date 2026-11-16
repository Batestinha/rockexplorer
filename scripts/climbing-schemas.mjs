import {ClimbingPlaceKindSchema,ClimbingPlaceStageSchema,OpportunityScopeSchema,SearchAreaDetailsSchema} from '../dist/climbing/place-domain.js';
import {DiscoveryOriginSchema} from '../dist/climbing/discovery-provenance.js';
import {RockSuiteClimbDeliverySchema,RockSuiteClimbReceiptSchema} from '../dist/climbing/climb-delivery.js';
import {FacilityDetailsSchema} from '../dist/climbing/facility.js';
import {RopedClimbSchema,CliffDetailsSchema} from '../dist/climbing/roped-model.js';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {zodToJsonSchema} from 'zod-to-json-schema';
import {ServedByParkingClaimSchema,ApproachClaimSchema,SourceCharacteristicClaimSchema,SourcePitchSequenceSchema,VariantOfClaimSchema,VARIANT_OF_FIELD} from '../dist/climbing/source-claims.js';
import {CLIMBING_CHARACTERISTIC_REGISTRY} from '../dist/climbing/characteristic-registry.js';
import {DevelopmentStageSchema,PARENT_KINDS} from '../dist/climbing/model.js';
import {SourceSpatialObservationV1Schema,SourceSubjectRelationV1Schema,ClimbingDisciplineFactV1Schema} from '../dist/climbing/spatial-observations.js';

const directory=new URL('../schemas/climbing/',import.meta.url),check=process.argv.includes('--check');
if(!check)await mkdir(directory,{recursive:true});
const definitions={climbing_place_kind:ClimbingPlaceKindSchema,climbing_place_stage:ClimbingPlaceStageSchema,opportunity_scope:OpportunityScopeSchema,search_area_details:SearchAreaDetailsSchema,discovery_origin:DiscoveryOriginSchema,climb_delivery:RockSuiteClimbDeliverySchema,climb_receipt:RockSuiteClimbReceiptSchema,climbing_facility:FacilityDetailsSchema,roped_climb:RopedClimbSchema,pitch_sequence:SourcePitchSequenceSchema,cliff_details:CliffDetailsSchema,served_by_parking:ServedByParkingClaimSchema,approach_route:ApproachClaimSchema,characteristic:SourceCharacteristicClaimSchema,
  development_stage:DevelopmentStageSchema,spatial_observation:SourceSpatialObservationV1Schema,
  subject_relation:SourceSubjectRelationV1Schema,climbing_discipline:ClimbingDisciplineFactV1Schema,[VARIANT_OF_FIELD]:VariantOfClaimSchema};
const wireFiles={spatial_observation:'source.spatial-observation.v1.schema.json',subject_relation:'source.subject-relation.v1.schema.json'};
const hashes={},claims={};
for(const [field,definition] of Object.entries(definitions)){
  const schema=zodToJsonSchema(definition,{$refStrategy:'none',target:'jsonSchema7'});
  const name=wireFiles[field]??`rockexplorer.${field}.schema.json`;
  schema.$id=wireFiles[field]?`https://contracts.topomare.invalid/${name}`:`https://contracts.topomare.invalid/rockexplorer/source/${field}.schema.json`;
  // JSON Schema equivalents of cross-field refinements in the owning Zod model.
  if(field==='approach_route'){
    schema.allOf=[{if:{properties:{line:{type:'object'}}},then:{properties:{lineOrigin:{const:'linked-map'}}},else:{properties:{lineOrigin:{type:'null'}}}}];
    schema.anyOf=[{properties:{line:{type:'object'}}},{properties:{directions:{type:'string',minLength:1,pattern:'\\S'}}}];
  }
  if(field==='characteristic')for(const branch of schema.anyOf??[]){
    if(branch.properties?.key?.const==='TIDE_DEPENDENT')branch.properties.value.dependencies={
      maximumUsableHeightMetres:['referenceStation','datum'],referenceStation:['maximumUsableHeightMetres','datum'],datum:['maximumUsableHeightMetres','referenceStation']};
  }
  const body=JSON.stringify(schema,null,2)+'\n';
  if(!['climbing_place_kind','climbing_place_stage','opportunity_scope','search_area_details','discovery_origin','climbing_facility','climb_delivery','climb_receipt'].includes(field))claims[field]=name;
  hashes[name]=createHash('sha256').update(body).digest('hex');
  if(check){if(await readFile(new URL(name,directory),'utf8')!==body)throw Error('Generated climbing schema is stale: '+name);}
  else await writeFile(new URL(name,directory),body);
}
const registry=JSON.stringify(CLIMBING_CHARACTERISTIC_REGISTRY,null,2)+'\n';
const registryName='rockexplorer.characteristics.json';hashes[registryName]=createHash('sha256').update(registry).digest('hex');
const {CONTAINER_DEFINITIONS}=await import('../dist/climbing/container-definitions.js');
const hierarchy=JSON.stringify({schemaVersion:1,containerKinds:['REGION','AREA','SECTOR'],parentKinds:PARENT_KINDS,
  containerDefinitions:CONTAINER_DEFINITIONS,newImportRules:{version:3,completeAncestry:true,positionedRocks:true,containerGeometry:'CHILDREN'}},null,2)+'\n';
const hierarchyName='rockexplorer.hierarchy.json';hashes[hierarchyName]=createHash('sha256').update(hierarchy).digest('hex');
const manifest=JSON.stringify({owner:'Batestinha/rockexplorer',generator:'scripts/climbing-schemas.mjs',claims,files:hashes},null,2)+'\n';
for(const [name,body] of [[registryName,registry],[hierarchyName,hierarchy],['manifest.json',manifest]]){
  if(check){if(await readFile(new URL(name,directory),'utf8')!==body)throw Error('Generated climbing metadata is stale: '+name);}
  else await writeFile(new URL(name,directory),body);
}
console.info(`${check?'Verified':'Generated'} climbing schemas in ${fileURLToPath(directory)}`);
