import {z} from 'zod';
export const UuidSchema=z.string().uuid();
export const Sha256Schema=z.string().regex(/^[a-f0-9]{64}$/u);
export const IsoDateTimeSchema=z.string().datetime({offset:true});
export const CoordinateSchema=z.tuple([z.number().finite().min(-180).max(180),z.number().finite().min(-90).max(90)]);
export const PointSchema=z.object({type:z.literal('Point'),coordinates:CoordinateSchema}).strict();
export {PointSchema as GeoJsonPointSchema};
