// Coordinate systems for the geographic dataset catalogue.
//
// A region names the coordinate systems its datasets and processing grid use. Nothing here assumes a country: a
// system is either one of the built-in definitions, a member of a rule (UTM zones), or a definition supplied in the
// regional configuration. A system that cannot be resolved stays unknown, and unknown systems are never processed.
//
// Projected coordinates are always handed out in metres ("metric processing grids"); a system's own unit (a survey
// foot, say) is applied only when reading or writing native dataset coordinates.
import {z} from 'zod';

export const ELLIPSOIDS={
  GRS80:{a:6378137,rf:298.257222101},WGS84:{a:6378137,rf:298.257223563},INTERNATIONAL_1924:{a:6378388,rf:297},
  AIRY_1830:{a:6377563.396,rf:299.3249646},BESSEL_1841:{a:6377397.155,rf:299.1528128},CLARKE_1866:{a:6378206.4,rf:294.9786982},
  CLARKE_1880_RGS:{a:6378249.145,rf:293.465},KRASSOWSKY_1940:{a:6378245,rf:298.3},
} as const;
export type EllipsoidName=keyof typeof ELLIPSOIDS;
const EllipsoidSchema=z.enum(Object.keys(ELLIPSOIDS) as [EllipsoidName,...EllipsoidName[]]);

/** Metres per unit. Angular systems use degrees and have no linear unit. */
export const LINEAR_UNITS={metre:1,foot:0.3048,'us-survey-foot':1200/3937,kilometre:1000} as const;
export type LinearUnit=keyof typeof LINEAR_UNITS;
const UnitSchema=z.enum(Object.keys(LINEAR_UNITS) as [LinearUnit,...LinearUnit[]]);

const Identifier=z.string().regex(/^(EPSG:[0-9]{4,6}|REGION:[A-Za-z0-9][A-Za-z0-9._-]{0,79})$/u);
const Latitude=z.number().finite().min(-90).max(90),Longitude=z.number().finite().min(-180).max(180);
/**
 * How the system's datum relates to WGS 84. EQUIVALENT means the two agree to well under the resolution of any
 * dataset used here (ETRS89, GDA94, NZGD2000, NAD83 at metre level). Otherwise the seven position-vector parameters
 * (metres, arc-seconds, parts per million) are required; without them the datum is unresolved.
 */
const DatumSchema=z.object({name:z.string().min(1).max(120),
  toWgs84:z.union([z.literal('EQUIVALENT'),z.tuple([z.number(),z.number(),z.number(),z.number(),z.number(),z.number(),z.number()])])}).strict();
const Common={id:Identifier,name:z.string().min(1).max(200),ellipsoid:EllipsoidSchema,datum:DatumSchema};
const False={falseEasting:z.number().finite(),falseNorthing:z.number().finite(),unit:UnitSchema.default('metre')};
export const CoordinateSystemSchema=z.discriminatedUnion('method',[
  z.object({...Common,method:z.literal('GEOGRAPHIC')}).strict(),
  z.object({...Common,method:z.literal('WEB_MERCATOR')}).strict(),
  z.object({...Common,method:z.literal('TRANSVERSE_MERCATOR'),latitudeOfOrigin:Latitude,centralMeridian:Longitude,
    scaleFactor:z.number().positive().max(2),...False}).strict(),
  z.object({...Common,method:z.literal('LAMBERT_CONFORMAL_CONIC_2SP'),latitudeOfOrigin:Latitude,centralMeridian:Longitude,
    standardParallel1:Latitude,standardParallel2:Latitude,...False}).strict(),
]);
export type CoordinateSystem=z.infer<typeof CoordinateSystemSchema>;
type Input=z.input<typeof CoordinateSystemSchema>;

const etrs={name:'ETRS89',toWgs84:'EQUIVALENT'} as const,wgs={name:'WGS 84',toWgs84:'EQUIVALENT'} as const;
const BUILT_IN:Input[]=[
  {id:'EPSG:4326',name:'WGS 84',method:'GEOGRAPHIC',ellipsoid:'WGS84',datum:wgs},
  {id:'EPSG:4258',name:'ETRS89',method:'GEOGRAPHIC',ellipsoid:'GRS80',datum:etrs},
  {id:'EPSG:4283',name:'GDA94',method:'GEOGRAPHIC',ellipsoid:'GRS80',datum:{name:'GDA94',toWgs84:'EQUIVALENT'}},
  {id:'EPSG:4167',name:'NZGD2000',method:'GEOGRAPHIC',ellipsoid:'GRS80',datum:{name:'NZGD2000',toWgs84:'EQUIVALENT'}},
  {id:'EPSG:4269',name:'NAD83',method:'GEOGRAPHIC',ellipsoid:'GRS80',datum:{name:'NAD83',toWgs84:'EQUIVALENT'}},
  {id:'EPSG:3857',name:'WGS 84 / Pseudo-Mercator',method:'WEB_MERCATOR',ellipsoid:'WGS84',datum:wgs},
  {id:'EPSG:3763',name:'ETRS89 / Portugal TM06',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:etrs,
    latitudeOfOrigin:39.668258333333333,centralMeridian:-8.133108333333334,scaleFactor:1,falseEasting:0,falseNorthing:0},
  {id:'EPSG:5016',name:'PTRA08 / UTM zone 28N',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'PTRA08',toWgs84:'EQUIVALENT'},
    latitudeOfOrigin:0,centralMeridian:-15,scaleFactor:0.9996,falseEasting:500000,falseNorthing:0},
  {id:'EPSG:5015',name:'PTRA08 / UTM zone 26N',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'PTRA08',toWgs84:'EQUIVALENT'},
    latitudeOfOrigin:0,centralMeridian:-27,scaleFactor:0.9996,falseEasting:500000,falseNorthing:0},
  {id:'EPSG:5014',name:'PTRA08 / UTM zone 25N',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',datum:{name:'PTRA08',toWgs84:'EQUIVALENT'},
    latitudeOfOrigin:0,centralMeridian:-33,scaleFactor:0.9996,falseEasting:500000,falseNorthing:0},
  {id:'EPSG:2193',name:'NZGD2000 / New Zealand Transverse Mercator 2000',method:'TRANSVERSE_MERCATOR',ellipsoid:'GRS80',
    datum:{name:'NZGD2000',toWgs84:'EQUIVALENT'},latitudeOfOrigin:0,centralMeridian:173,scaleFactor:0.9996,falseEasting:1600000,falseNorthing:10000000},
  {id:'EPSG:3112',name:'GDA94 / Geoscience Australia Lambert',method:'LAMBERT_CONFORMAL_CONIC_2SP',ellipsoid:'GRS80',
    datum:{name:'GDA94',toWgs84:'EQUIVALENT'},latitudeOfOrigin:0,centralMeridian:134,standardParallel1:-18,standardParallel2:-36,falseEasting:0,falseNorthing:0},
  {id:'EPSG:2154',name:'RGF93 / Lambert-93',method:'LAMBERT_CONFORMAL_CONIC_2SP',ellipsoid:'GRS80',datum:{name:'RGF93',toWgs84:'EQUIVALENT'},
    latitudeOfOrigin:46.5,centralMeridian:3,standardParallel1:49,standardParallel2:44,falseEasting:700000,falseNorthing:6600000},
  {id:'EPSG:2229',name:'NAD83 / California zone 5 (ftUS)',method:'LAMBERT_CONFORMAL_CONIC_2SP',ellipsoid:'GRS80',datum:{name:'NAD83',toWgs84:'EQUIVALENT'},
    latitudeOfOrigin:33.5,centralMeridian:-118,standardParallel1:35.46666666666667,standardParallel2:34.03333333333333,
    falseEasting:6561666.667,falseNorthing:1640416.667,unit:'us-survey-foot'},
  {id:'EPSG:27700',name:'OSGB36 / British National Grid',method:'TRANSVERSE_MERCATOR',ellipsoid:'AIRY_1830',
    datum:{name:'OSGB36',toWgs84:[446.448,-125.157,542.06,0.15,0.247,0.842,-20.489]},
    latitudeOfOrigin:49,centralMeridian:-2,scaleFactor:0.9996012717,falseEasting:400000,falseNorthing:-100000},
  {id:'EPSG:23030',name:'ED50 / UTM zone 30N',method:'TRANSVERSE_MERCATOR',ellipsoid:'INTERNATIONAL_1924',
    datum:{name:'ED50',toWgs84:[-87,-98,-121,0,0,0,0]},latitudeOfOrigin:0,centralMeridian:-3,scaleFactor:0.9996,falseEasting:500000,falseNorthing:0},
];
const builtIn=new Map(BUILT_IN.map(system=>[system.id,CoordinateSystemSchema.parse(system)]));

/** UTM zones are a rule, not a list: WGS 84 north and south, and ETRS89 north for the European zones. */
function utm(code:number):CoordinateSystem|undefined{
  const family=code>=32601&&code<=32660?['WGS 84','N',code-32600] as const:code>=32701&&code<=32760?['WGS 84','S',code-32700] as const
    :code>=25828&&code<=25838?['ETRS89','N',code-25800] as const:undefined;
  if(!family)return undefined;
  const [datum,hemisphere,zone]=family;
  return CoordinateSystemSchema.parse({id:'EPSG:'+code,name:`${datum} / UTM zone ${zone}${hemisphere}`,method:'TRANSVERSE_MERCATOR',
    ellipsoid:datum==='ETRS89'?'GRS80':'WGS84',datum:{name:datum,toWgs84:'EQUIVALENT'},latitudeOfOrigin:0,centralMeridian:zone*6-183,
    scaleFactor:0.9996,falseEasting:500000,falseNorthing:hemisphere==='S'?10000000:0});
}

/**
 * The definition of a coordinate system, or undefined when it is not known. Regional definitions come first, so a
 * region can supply a system this file has never heard of; they may not redefine a built-in EPSG code differently.
 */
export function resolveCoordinateSystem(id:string,regional:readonly CoordinateSystem[]=[]):CoordinateSystem|undefined{
  const local=regional.find(system=>system.id===id);
  if(local)return local;
  const known=builtIn.get(id);
  if(known)return known;
  const code=/^EPSG:([0-9]{4,6})$/u.exec(id);
  return code?utm(Number(code[1])):undefined;
}
export function knownCoordinateSystems():CoordinateSystem[]{return [...builtIn.values()];}

type Pair=readonly [number,number];
const rad=Math.PI/180;
const shape=(name:EllipsoidName)=>{const {a,rf}=ELLIPSOIDS[name],f=1/rf;return {a,f,e2:f*(2-f),e:Math.sqrt(f*(2-f)),n:f/(2-f)};};

// Transverse Mercator by the Krüger series in the third flattening (to n^4): better than a millimetre within the
// width of any national grid, and the same series forwards and backwards.
function transverseMercator(system:Extract<CoordinateSystem,{method:'TRANSVERSE_MERCATOR'}>){
  const {a,e,n}=shape(system.ellipsoid),n2=n*n,n3=n2*n,n4=n3*n;
  const A=a/(1+n)*(1+n2/4+n4/64);
  const alpha=[n/2-2*n2/3+5*n3/16+41*n4/180,13*n2/48-3*n3/5+557*n4/1440,61*n3/240-103*n4/140,49561*n4/161280];
  const beta=[n/2-2*n2/3+37*n3/96-n4/360,n2/48+n3/15-437*n4/1440,17*n3/480-37*n4/840,4397*n4/161280];
  // Rectifying latitude series for the meridian arc at the latitude of origin.
  const arc=(phi:number)=>{
    const t=Math.sinh(Math.atanh(Math.sin(phi))-e*Math.atanh(e*Math.sin(phi))),xi=Math.atan2(t,1);
    return A*(xi+alpha.reduce((sum,term,j)=>sum+term*Math.sin(2*(j+1)*xi),0));
  };
  const k=system.scaleFactor,lon0=system.centralMeridian*rad,m0=arc(system.latitudeOfOrigin*rad);
  return {
    forward([lon,lat]:Pair):[number,number]{
      const phi=lat*rad,lam=lon*rad-lon0;
      const t=Math.sinh(Math.atanh(Math.sin(phi))-e*Math.atanh(e*Math.sin(phi)));
      const xi=Math.atan2(t,Math.cos(lam)),eta=Math.atanh(Math.sin(lam)/Math.sqrt(1+t*t));
      let x=eta,y=xi;
      for(let j=0;j<4;j++){x+=alpha[j]!*Math.cos(2*(j+1)*xi)*Math.sinh(2*(j+1)*eta);y+=alpha[j]!*Math.sin(2*(j+1)*xi)*Math.cosh(2*(j+1)*eta);}
      return [system.falseEasting*LINEAR_UNITS[system.unit]+k*A*x,system.falseNorthing*LINEAR_UNITS[system.unit]+k*(A*y-m0)];
    },
    inverse([x,y]:Pair):[number,number]{
      const xi=(y-system.falseNorthing*LINEAR_UNITS[system.unit]+k*m0)/(k*A),eta=(x-system.falseEasting*LINEAR_UNITS[system.unit])/(k*A);
      let xi1=xi,eta1=eta;
      for(let j=0;j<4;j++){xi1-=beta[j]!*Math.sin(2*(j+1)*xi)*Math.cosh(2*(j+1)*eta);eta1-=beta[j]!*Math.cos(2*(j+1)*xi)*Math.sinh(2*(j+1)*eta);}
      const chi=Math.asin(Math.sin(xi1)/Math.cosh(eta1));
      // Conformal latitude back to geodetic latitude by fixed-point iteration (converges in a few steps).
      let phi=chi;
      for(let i=0;i<8;i++)phi=Math.asin(Math.tanh(Math.atanh(Math.sin(chi))+e*Math.atanh(e*Math.sin(phi))));
      return [(lon0+Math.atan2(Math.sinh(eta1),Math.cos(xi1)))/rad,phi/rad];
    },
  };
}

// Lambert Conformal Conic with two standard parallels (Snyder; EPSG method 9802).
function lambert(system:Extract<CoordinateSystem,{method:'LAMBERT_CONFORMAL_CONIC_2SP'}>){
  const {a,e,e2}=shape(system.ellipsoid);
  const m=(phi:number)=>Math.cos(phi)/Math.sqrt(1-e2*Math.sin(phi)**2);
  const t=(phi:number)=>Math.tan(Math.PI/4-phi/2)/((1-e*Math.sin(phi))/(1+e*Math.sin(phi)))**(e/2);
  const p1=system.standardParallel1*rad,p2=system.standardParallel2*rad,p0=system.latitudeOfOrigin*rad,lon0=system.centralMeridian*rad;
  const n=Math.abs(p1-p2)<1e-12?Math.sin(p1):(Math.log(m(p1))-Math.log(m(p2)))/(Math.log(t(p1))-Math.log(t(p2)));
  const F=m(p1)/(n*t(p1)**n),r=(phi:number)=>a*F*t(phi)**n,r0=r(p0);
  const fe=system.falseEasting*LINEAR_UNITS[system.unit],fn=system.falseNorthing*LINEAR_UNITS[system.unit];
  return {
    forward([lon,lat]:Pair):[number,number]{
      const radius=r(lat*rad),theta=n*(lon*rad-lon0);
      return [fe+radius*Math.sin(theta),fn+r0-radius*Math.cos(theta)];
    },
    inverse([x,y]:Pair):[number,number]{
      const dx=x-fe,dy=r0-(y-fn),radius=Math.sign(n)*Math.hypot(dx,dy),theta=Math.atan2(Math.sign(n)*dx,Math.sign(n)*dy);
      const tt=(radius/(a*F))**(1/n);
      let phi=Math.PI/2-2*Math.atan(tt);
      for(let i=0;i<8;i++)phi=Math.PI/2-2*Math.atan(tt*((1-e*Math.sin(phi))/(1+e*Math.sin(phi)))**(e/2));
      return [(theta/n+lon0)/rad,phi/rad];
    },
  };
}

const sphere=6378137;
const webMercator={
  forward:([lon,lat]:Pair):[number,number]=>[sphere*lon*rad,sphere*Math.log(Math.tan(Math.PI/4+Math.max(-85.06,Math.min(85.06,lat))*rad/2))],
  inverse:([x,y]:Pair):[number,number]=>[x/sphere/rad,(2*Math.atan(Math.exp(y/sphere))-Math.PI/2)/rad],
};
const identity={forward:([lon,lat]:Pair):[number,number]=>[lon,lat],inverse:([lon,lat]:Pair):[number,number]=>[lon,lat]};

// Datum shift: geodetic → geocentric → seven-parameter position vector → geodetic on the other ellipsoid.
function shift(from:EllipsoidName,to:EllipsoidName,parameters:readonly number[],inverse:boolean){
  const source=shape(from),target=shape(to);
  const [dx,dy,dz,rx,ry,rz,ds]=parameters as [number,number,number,number,number,number,number];
  const seconds=Math.PI/648000,sign=inverse?-1:1,scale=1+sign*ds*1e-6;
  const ax=sign*rx*seconds,ay=sign*ry*seconds,az=sign*rz*seconds;
  return ([lon,lat]:Pair):[number,number]=>{
    const phi=lat*rad,lam=lon*rad,N=source.a/Math.sqrt(1-source.e2*Math.sin(phi)**2);
    const X=N*Math.cos(phi)*Math.cos(lam),Y=N*Math.cos(phi)*Math.sin(lam),Z=N*(1-source.e2)*Math.sin(phi);
    const x=sign*dx+scale*(X-az*Y+ay*Z),y=sign*dy+scale*(az*X+Y-ax*Z),z=sign*dz+scale*(-ay*X+ax*Y+Z);
    const p=Math.hypot(x,y);
    let latitude=Math.atan2(z,p*(1-target.e2));
    for(let i=0;i<6;i++){const n=target.a/Math.sqrt(1-target.e2*Math.sin(latitude)**2);latitude=Math.atan2(z+target.e2*n*Math.sin(latitude),p);}
    return [Math.atan2(y,x)/rad,latitude/rad];
  };
}

export interface Projector{
  readonly system:CoordinateSystem;
  /** True when coordinates are longitude and latitude in degrees. */
  readonly geographic:boolean;
  /** WGS 84 longitude, latitude → projected metres (or degrees for a geographic system). */
  forward(point:Pair):[number,number];
  /** Projected metres (or degrees) → WGS 84 longitude, latitude. */
  inverse(point:Pair):[number,number];
  /** A dataset's own coordinates (its unit) ↔ projected metres. */
  fromNative(point:Pair):[number,number];
  toNative(point:Pair):[number,number];
}

/** The transformation between WGS 84 and a resolved coordinate system. */
export function projector(system:CoordinateSystem):Projector{
  const plane=system.method==='TRANSVERSE_MERCATOR'?transverseMercator(system):system.method==='LAMBERT_CONFORMAL_CONIC_2SP'?lambert(system)
    :system.method==='WEB_MERCATOR'?webMercator:identity;
  const parameters=system.datum.toWgs84;
  const toDatum=parameters==='EQUIVALENT'?(point:Pair):[number,number]=>[point[0],point[1]]:shift('WGS84',system.ellipsoid,parameters,true);
  const fromDatum=parameters==='EQUIVALENT'?(point:Pair):[number,number]=>[point[0],point[1]]:shift(system.ellipsoid,'WGS84',parameters,false);
  const unit=system.method==='TRANSVERSE_MERCATOR'||system.method==='LAMBERT_CONFORMAL_CONIC_2SP'?LINEAR_UNITS[system.unit]:1;
  return {system,geographic:system.method==='GEOGRAPHIC',
    forward:point=>plane.forward(toDatum(point)),inverse:point=>fromDatum(plane.inverse(point)),
    fromNative:([x,y])=>[x*unit,y*unit],toNative:([x,y])=>[x/unit,y/unit]};
}

/** Project coordinates that are already on the system's own datum (no datum shift), for checking against published examples. */
export function projectOnDatum(system:CoordinateSystem,point:Pair):[number,number]{
  const plane=system.method==='TRANSVERSE_MERCATOR'?transverseMercator(system):system.method==='LAMBERT_CONFORMAL_CONIC_2SP'?lambert(system)
    :system.method==='WEB_MERCATOR'?webMercator:identity;
  return plane.forward(point);
}

/**
 * Read a coordinate system identity out of the text datasets carry: "EPSG:3763", an OGC URN, a legacy GeoJSON crs
 * name, or WKT with an authority at its root. Returns the identifier only; whether it is known is a separate question.
 */
export function coordinateSystemIdentity(text:string|null|undefined):string|undefined{
  if(!text)return undefined;
  const value=text.trim();
  const direct=/^(?:EPSG:|urn:ogc:def:crs:EPSG:[0-9.]*:|https?:\/\/www\.opengis\.net\/def\/crs\/EPSG\/[0-9.]+\/)([0-9]{4,6})$/iu.exec(value);
  if(direct)return 'EPSG:'+direct[1];
  if(/^(?:urn:ogc:def:crs:OGC:[0-9.]*:CRS84|CRS:84|OGC:CRS84)$/iu.test(value))return 'EPSG:4326';
  // WKT 1 ends its root with AUTHORITY["EPSG","n"]]; WKT 2 with ID["EPSG",n]]. Inner authorities belong to parts.
  if(/^(COMPD_CS|COMPOUNDCRS)\s*\[/iu.test(value)){
    // A compound system is a horizontal system plus heights; positions are in its horizontal part.
    const start=value.search(/(?:PROJCS|GEOGCS|PROJCRS|GEOGCRS|GEODCRS)\s*\[/iu);
    if(start<0)return undefined;
    let depth=0,quoted=false;
    for(let at=start;at<value.length;at++){
      const char=value[at];
      if(char==='"')quoted=!quoted;
      else if(!quoted&&char==='[')depth++;
      else if(!quoted&&char===']'&&--depth===0)return coordinateSystemIdentity(value.slice(start,at+1));
    }
    return undefined;
  }
  const root=/(?:AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?([0-9]{4,6})"?\s*\]|ID\s*\[\s*"EPSG"\s*,\s*([0-9]{4,6})[^\]]*\])\s*\]\s*$/iu.exec(value);
  if(root&&/^(PROJCS|GEOGCS|PROJCRS|GEOGCRS|GEODCRS)\s*\[/iu.test(value))return 'EPSG:'+(root[1]??root[2]);
  return undefined;
}
