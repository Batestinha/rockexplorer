import {z} from 'zod';
import * as A from './access-v3.js';
import {UuidSchema} from './source-common.js';
export const AccessCommandSchema=z.discriminatedUnion('operation',[
  z.object({operation:z.literal('CREATE'),request:A.ApproachCreateRequestV3Schema}).strict(),
  z.object({operation:z.literal('IDENTITY'),id:UuidSchema,request:A.ApproachIdentityPatchV3Schema}).strict(),
  z.object({operation:z.literal('SEGMENT'),id:UuidSchema,segmentId:UuidSchema,request:A.ApproachSegmentPatchV3Schema}).strict(),
  z.object({operation:z.literal('PATH'),id:UuidSchema,pathId:UuidSchema,request:A.ApproachPathPatchV3Schema}).strict(),
  z.object({operation:z.literal('OWNERS'),id:UuidSchema,request:A.ApproachMembershipPatchV3Schema}).strict(),
  z.object({operation:z.literal('RETIRE'),id:UuidSchema,request:A.ApproachRetireV3Schema}).strict(),
  z.object({operation:z.literal('PREFERENCES'),id:UuidSchema,request:A.SectorApproachPreferencesV3Schema}).strict(),
  z.object({operation:z.literal('CREATE_PARKING'),request:A.RockdevParkingCreateRequestV3Schema}).strict(),
  z.object({operation:z.literal('UPDATE_PARKING'),id:UuidSchema,request:A.RockdevParkingUpdateRequestV3Schema}).strict(),
  z.object({operation:z.literal('RETIRE_PARKING'),id:UuidSchema,request:A.RockdevParkingRetireRequestV3Schema}).strict(),
]);
export type AccessCommand=z.infer<typeof AccessCommandSchema>;
