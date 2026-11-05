import {z} from 'zod';
export const UuidSchema=z.string().uuid();
export const Sha256Schema=z.string().regex(/^[a-f0-9]{64}$/u);
export const IsoDateTimeSchema=z.string().datetime({offset:true});
export {PointSchema as GeoJsonPointSchema} from './model.js';
