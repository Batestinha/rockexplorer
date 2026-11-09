import {describe,expect,it} from 'vitest';
import {sourceSubjectPlace,type SourceSubjectFact} from '../src/source-subject.js';

const place=(x:number,y:number,metres:number|null,sequence:number,extra:Record<string,unknown>={}):SourceSubjectFact=>({sequence,subjectKind:'boulder',field:'spatial_observation',
  value:{role:'subject_position',normalized:{geometry:{type:'Point',coordinates:[x,y]}},positionalUncertainty:metres===null?null:{horizontalMetres:metres},raw:{basis:'source_geometry'},extent:null,...extra}});
const fact=(field:string,value:unknown,sequence=1,subjectKind='boulder'):SourceSubjectFact=>({sequence,subjectKind,field,value});

describe('a place from a source',()=>{
 it('is where its most exact position says, whichever arrived last',()=>{
  const found=sourceSubjectPlace([place(1,1,10,1),place(2,2,73.5,2),place(3,3,3000,3)]);
  expect(found.position?.coordinates).toEqual([1,1]);expect(found.positionUncertaintyMetres).toBe(10);
 });
 it('takes the latest of equally exact positions',()=>{
  expect(sourceSubjectPlace([place(1,1,10,1),place(2,2,10,2)]).position?.coordinates).toEqual([2,2]);
 });
 it('treats a printed coordinate as exact and an unstated calculation as least exact',()=>{
  const printed=place(1,1,null,1,{raw:{basis:'printed_coordinates'}});
  expect(sourceSubjectPlace([printed,place(2,2,10,2)]).position?.coordinates).toEqual([1,1]);
  expect(sourceSubjectPlace([place(1,1,null,1),place(2,2,3000,2)]).position?.coordinates).toEqual([2,2]);
 });
 it('never puts a boulder at a reference point, but a sector may start at one',()=>{
  const reference=place(9,9,1,5,{role:'area_reference'});
  expect(sourceSubjectPlace([reference]).position).toBeNull();
  expect(sourceSubjectPlace([{...reference,subjectKind:'sector'}]).position?.coordinates).toEqual([9,9]);
  expect(sourceSubjectPlace([{...reference,subjectKind:'sector'},{...place(1,1,3000,1),subjectKind:'sector'}]).position?.coordinates).toEqual([1,1]);
 });
 it('anchors a place on a coordinate its sheet prints without saying what it marks, never a boulder, and after anything specific',()=>{
  const printed=place(5,5,null,1,{role:'unknown',raw:{basis:'printed_coordinates'}});
  expect(sourceSubjectPlace([printed]).position).toBeNull();
  expect(sourceSubjectPlace([{...printed,subjectKind:'area'}]).position?.coordinates).toEqual([5,5]);
  expect(sourceSubjectPlace([{...printed,subjectKind:'area'},{...place(9,9,500,2,{role:'area_reference'}),subjectKind:'area'}]).position?.coordinates).toEqual([9,9]);
  expect(sourceSubjectPlace([{...place(5,5,null,1,{role:'unknown'}),subjectKind:'area'}]).position).toBeNull();
 });
 it('keeps the mark the guide prints, the latest one, and none when it prints none',()=>{
  expect(sourceSubjectPlace([fact('source_label','1',1,'problem'),fact('source_label'," 2' ",2,'problem')]).label).toBe("2'");
  expect(sourceSubjectPlace([fact('name','Obélix',1,'problem')]).label).toBeNull();
 });
 it('is called what is printed, then by its label, then by what it is',()=>{
  expect(sourceSubjectPlace([fact('name','Bikini'),fact('source_label','J')]).name).toBe('Bikini');
  expect(sourceSubjectPlace([fact('source_name','Printed')]).name).toBe('Printed');
  expect(sourceSubjectPlace([fact('source_label','A')]).name).toBe('Boulder A');
  expect(sourceSubjectPlace([fact('map_position',{})]).name).toBe('Unnamed boulder');
  expect(sourceSubjectPlace([fact('name',{type:'source_alternatives',value:null})]).name).toBe('Unnamed boulder');
 });
 it('belongs to what its latest relation says, then what its position says',()=>{
  const relation=(id:string,sequence:number)=>fact('subject_relation',{relation:'parent',targetSourceSubjectId:id},sequence);
  expect(sourceSubjectPlace([relation('a',2),relation('z',1)]).parentId).toBe('a');
  expect(sourceSubjectPlace([place(1,1,1,1,{subject:{parentSourceSubjectId:'s'}})]).parentId).toBe('s');
  expect(sourceSubjectPlace([fact('name','x')]).parentId).toBeNull();
 });
 it('ignores what has been retracted',()=>{
  expect(sourceSubjectPlace([{...place(1,1,1,2),operation:'retract'},place(2,2,50,1)]).position?.coordinates).toEqual([2,2]);
 });
 it('does not place a container by a position or extent calculated from its boulders',()=>{
  const calculated={normalization:{recipeVersion:'source-sketch-georeference-v1'},extent:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}};
  expect(sourceSubjectPlace([{...place(1,1,50,1,calculated),subjectKind:'sector'}])).toMatchObject({position:null,footprint:null});
  expect(sourceSubjectPlace([{...place(1,1,50,1,calculated),subjectKind:'sector'},{...place(2,2,80,2),subjectKind:'sector'}]).position?.coordinates).toEqual([2,2]);
  expect(sourceSubjectPlace([place(1,1,50,1,calculated)])).toMatchObject({position:{coordinates:[1,1]},positionUncertaintyMetres:50});
  // A landmark or parking marked on the sketch is placed by its own mark, like a boulder.
  expect(sourceSubjectPlace([{...place(1,1,50,1,calculated),subjectKind:'place'}]).position?.coordinates).toEqual([1,1]);
 });
 it('takes a stated boundary before the extent of its position',()=>{
  const polygon={type:'Polygon',coordinates:[]},extent={type:'Polygon',coordinates:[[[0,0]]]};
  expect(sourceSubjectPlace([place(1,1,1,1,{extent})]).footprint).toEqual(extent);
  expect(sourceSubjectPlace([place(1,1,1,1,{extent}),{...fact('spatial_observation',{role:'boundary',normalized:{geometry:polygon}},2)}]).footprint).toEqual(polygon);
 });
 it('selects current scalar grades and descriptions in sequence order while retaining structured alternatives as evidence',()=>{
  const facts=[fact('grade','7a+',2),fact('grade','6b+',4),fact('grade',{type:'source_alternatives',values:['6c','7a']},5),
    fact('description',{type:'not_available'},6),fact('description','  Stand start  ',3),fact('notes','Fallback note',7)];
  expect(sourceSubjectPlace(facts)).toMatchObject({grade:'6b+',description:'Stand start'});
  expect(sourceSubjectPlace([...facts].reverse())).toMatchObject({grade:'6b+',description:'Stand start'});
  expect(sourceSubjectPlace([fact('grade',{type:'source_alternatives',values:['6c','7a']}),fact('description',{type:'not_available'}),fact('notes',' Note ')])).toMatchObject({grade:null,description:'Note'});
  expect(sourceSubjectPlace([{...fact('grade','8a',99),operation:'retract'},fact('grade','6a',1)])).toMatchObject({grade:'6a'});
 });
});
