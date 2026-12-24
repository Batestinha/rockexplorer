import {describe,expect,it} from 'vitest';
import {accessText} from '../src/climbing/access-text.js';
describe('access paragraphs in a place description',()=>{
 it('separates directions and restrictions without changing a word',()=>{
  const text='Wall above the sea.\n\nAccess: Park by the last houses.\nWalk down.\n\nAccess: Restrições de escalada devido à nidificação de aves.\n\nHistory: Opened in 1990.';
  expect(accessText(text)).toEqual({description:'Wall above the sea.\n\nHistory: Opened in 1990.',notes:['Park by the last houses.\nWalk down.'],
   notices:['Restrições de escalada devido à nidificação de aves.']});
 });
 it.each(['No máximo 12 escaladores por setor.','A maximum of 6 climbers.','Climbing is not allowed in spring.','Closed to climbing: nesting falcons.','Escalada proibida.'])('treats %s as a restriction',text=>{
  expect(accessText('Access: '+text)).toEqual({description:'',notes:[],notices:[text]});
 });
 it.each(['A escalada no Arco só é possível na maré baixa.','De difícil acesso.','Pass through the gate.','5 minutes from the parking.'])('keeps %s with the directions',text=>{
  expect(accessText('Access: '+text)).toEqual({description:'',notes:[text],notices:[]});
 });
 it('leaves restriction words outside an access paragraph in the description',()=>{
  expect(accessText('Restricted space under the roof.').description).toBe('Restricted space under the roof.');
  expect(accessText(undefined)).toEqual({description:'',notes:[],notices:[]});
 });
});
