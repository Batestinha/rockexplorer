export type Coordinate=[number,number];
export type NavigationRequest={origin:Coordinate;destination:Coordinate;mode:'walking'|'cycling'|'car';language:'pt-PT'|'en-US'};
export type NavigationCore=()=>Promise<typeof import('@stadiamaps/ferrostar')>;
