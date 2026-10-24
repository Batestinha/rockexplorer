import {describe,it,expect} from 'vitest';
import {displayProblemReferences,editProblemReferenceText,serializeProblemReferences,problemReferenceToken} from '../src/problem-reference-text.js';
const id='10000000-0000-4000-8000-000000000001';
describe('stable problem references',()=>{
 it('follows renamed and renumbered lines without changing stored prose',()=>{
   const value='Start as '+problemReferenceToken(id)+', then traverse left.';
   expect(displayProblemReferences(value,[{id,name:'Problem 2'}]).text).toBe('Start as @Problem 2, then traverse left.');
   expect(displayProblemReferences(value,[{id,name:'North arete'}]).text).toBe('Start as @North arete, then traverse left.');
 });
 it('keeps references through ordinary editing and drops only a mention edited as prose',()=>{
   const value='Use '+problemReferenceToken(id)+' and finish.';
   const before=displayProblemReferences(value,[{id,name:'Problem 2'}]);
   const after='First, '+before.text;
   expect(serializeProblemReferences(after,editProblemReferenceText(before.text,after,before.mentions))).toBe('First, '+value);
   const edited=before.text.replace('Problem 2','the crack');
   expect(serializeProblemReferences(edited,editProblemReferenceText(before.text,edited,before.mentions))).toBe('Use @the crack and finish.');
 });
 it('handles missing or archived references without exposing storage identifiers',()=>{
   expect(displayProblemReferences(problemReferenceToken(id),[]).text).toBe('@Unavailable problem');
   expect(displayProblemReferences('email@example.com and [[problem:invalid]]',[]).text).toBe('email@example.com and [[problem:invalid]]');
 });
});
