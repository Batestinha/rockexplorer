import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ClimbingInformation} from '../src/ClimbingInformation.js';

describe('qualified equipment presentation',()=>{
 it('retains a general condition note without inventing an equipment type',()=>{
  const html=renderToStaticMarkup(<ClimbingInformation kind="ROUTE" section="climbing" information={{schemaVersion:1,
   equipment:[{id:'condition',text:'Equipment was in good condition in 2021.',sourceDate:'2021'}]}}/>);
  expect(html).toContain('Equipment was in good condition in 2021.');
  expect(html).not.toContain('Other equipment');expect(html).not.toContain('<strong>');
 });
 it('keeps the component heading when the source identifies it',()=>{
  const html=renderToStaticMarkup(<ClimbingInformation kind="PITCH" section="climbing" information={{schemaVersion:1,
   equipment:[{id:'bolts',component:'BOLTS',text:'Bolts were in good condition in 2021.'}]}}/>);
  expect(html).toContain('<strong>Bolts</strong>');expect(html).toContain('Bolts were in good condition in 2021.');
 });
});
