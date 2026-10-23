import {it,expect} from 'vitest';
import {searchOfflineGeography,type GeographicRegion} from '../src/map/offline-geography.js';
const region:GeographicRegion={snapshot:{snapshotId:'fixture',snapshotAt:'2026-10-23T00:00:00Z'},bounds:{west:-9.2,east:-9,south:38.4,north:38.5},entries:[
 {featureId:'beach',name:'Praia da Califórnia',aliases:['California Beach'],category:'beach',locality:'Sesimbra',localityRelation:'WITHIN',territory:'MAINLAND',location:{type:'Point',coordinates:[-9.09,38.44]},bounds:null,importance:.5},
 {featureId:'cafe',name:'California café',aliases:[],category:'cafe',locality:'Sesimbra',localityRelation:'WITHIN',territory:'MAINLAND',location:{type:'Point',coordinates:[-9.09,38.44]},bounds:null,importance:.4},
]};
it('matches accents, aliases and misspellings without working-place data',()=>{
 for(const q of ['california','californa','California Beach'])expect(searchOfflineGeography({q,limit:25},[region]).entries.some(e=>e.featureId==='beach')).toBe(true);
 expect(searchOfflineGeography({q:'',limit:25},[]).state).toBe('UNAVAILABLE');
});
it('binds offline cursors to the query and exact saved snapshot',()=>{
 const first=searchOfflineGeography({q:'california',limit:1},[region]);expect(first.nextCursor).toBeTruthy();
 const next=searchOfflineGeography({q:'california',limit:1,geographicCursor:first.nextCursor!},[region]);expect(next.entries[0]?.featureId).not.toBe(first.entries[0]?.featureId);
 expect(()=>searchOfflineGeography({q:'other',limit:1,geographicCursor:first.nextCursor!},[region])).toThrow(/changed/);
 expect(()=>searchOfflineGeography({q:'california',limit:1,geographicCursor:first.nextCursor!},[{...region,snapshot:{...region.snapshot,snapshotId:'new'}}])).toThrow(/changed/);
});
