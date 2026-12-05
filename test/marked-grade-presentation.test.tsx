import {describe,it,expect} from 'vitest';
import type {ReactNode} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {PlaceChildList} from '../src/PlacePresentation.js';
import {RopedDetails} from '../src/RopedDetails.js';
import {RatingDetails} from '../src/RatingDetails.js';
import {emptyRouteStructure} from '../src/climbing/roped-model.js';
import {convertRouteGrade} from '../src/climbing/route-grades.js';
import {resolveRatings} from '../src/climbing/ratings.js';
import type {Verification} from '../src/climbing/unverified.js';

const verification:Verification={unverified:[{field:'grade',reason:'DOUBTFUL',sourceIds:['literal'],since:'2026-12-05T00:00:00Z',note:'Competing publisher reading'}]};
const render=(node:ReactNode)=>renderToStaticMarkup(<ExplorerProvider t={k=>k} locale="en-GB">{node}</ExplorerProvider>);
const marks=(html:string)=>html.match(/data-unverified-field="grade"/gu)?.length??0;
describe('current grade and all dependent displayed representations',()=>{
 it('marks a child grade rather than its name or an unrelated sibling',()=>{
  const html=render(<PlaceChildList children={[{placeId:'a',name:'Marked route',kind:'ROUTE',grade:'6c',verification},{placeId:'b',name:'Other route',kind:'ROUTE',grade:'6b'}]} onSelect={()=>{}} onHighlight={()=>{}}/>);
  expect(html).toContain('6c');expect(html).toContain('6b');expect(html).toContain('Competing publisher reading');expect(marks(html)).toBe(1);
 });
 it('marks a grade conversion and an independently marked pitch, not an unmarked pitch',()=>{
  const html=render(<RopedDetails item={{id:'route',kind:'ROUTE',name:'Route',details:{verification,gradeConversion:convertRouteGrade({system:'French',value:'6c'}),route:{...emptyRouteStructure(),pitchIds:['p1','p2']}}}}
   related={[{id:'p1',kind:'PITCH',name:'P1',details:{gradeValue:'6c',verification}},{id:'p2',kind:'PITCH',name:'P2',details:{gradeValue:'6b'}}]}/>);
  expect(html).toContain('P1');expect(html).toContain('P2');expect(marks(html)).toBe(2);
 });
 it('labels an uncertain source baseline, without labelling independent consensus as that source value',()=>{
  const ratings=resolveRatings({kind:'ROUTE',createdByHuman:false,baseline:{system:'French',value:'6c'},sourceQuality:null});
  expect(marks(render(<RatingDetails ratings={ratings} verification={verification}/>))).toBe(1);
  const current={...ratings,grade:{...ratings.grade,status:'CONSENSUS' as const,everEstablished:true,value:{system:'French',value:'6b'},voters:5}};
  const html=render(<RatingDetails ratings={current} verification={verification}/>);
  expect(html).toContain('6c');expect(html).toContain('6b');expect(marks(html)).toBe(1);expect(html).toContain('Starting/source grade');
 });
});
