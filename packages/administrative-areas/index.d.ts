/** A first statistical region: NUTS 2 in Europe, the first-level division elsewhere (grouped by the source's own
 * regions where a country has more than 60). Outlines stay within 500 m of the source and are delta-encoded. */
export type AdministrativeRegionRecord={
  id:string;level:1;country:string;name:string;names?:{en?:string|null;pt?:string|null};
  label:[number,number];bounds:[number,number,number,number];
  /** Polygons, each a list of rings; a ring is [x0,y0,dx1,dy1,...] in 1e-4 degree units. */
  rings:number[][][];source:'nuts'|'ne-admin1'|'ne-admin1-group'};
/** A country. `mainBounds` cover its largest landmass, which decides when it opens on the map. */
export type AdministrativeCountryRecord={
  id:string;level:0;country:string;name:string;names?:{en?:string|null;pt?:string|null};
  label:[number,number];bounds:[number,number,number,number];mainBounds:[number,number,number,number];hasRegions:boolean};
export declare const GRID_DEGREES:number;
export declare const COUNTRIES:readonly AdministrativeCountryRecord[];
/** "x,y" (floor of degrees / GRID_DEGREES) to the countries a point in that cell may lie in. */
export declare const GRID:Readonly<Record<string,readonly string[]>>;
export declare const REGION_LOADERS:Readonly<Record<string,()=>Promise<readonly AdministrativeRegionRecord[]>>>;
export declare const SOURCES:readonly {file:string;sha256:string;url:string;attribution:string}[];
export declare const ATTRIBUTION:string;
