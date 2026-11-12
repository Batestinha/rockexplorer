import {randomUUID} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {sourceRecordContribution,type CurrentSourceFact} from '../src/source-record.js';
import {sourcePayload} from './source-fixtures.js';
import {learningSupport} from '../../../src/climbing/learning.js';
import {SourceSpatialObservationV1Schema} from '../../../src/climbing/spatial-observations.js';

function fixture(){
  const p=sourcePayload(),name=p.facts[0]!;
  const spatial=SourceSpatialObservationV1Schema.parse({schemaVersion:1,contract:'source.spatial-observation.v1',
    subject:{sourceSubjectId:name.sourceSubjectId,kind:'boulder',parentSourceSubjectId:'sector'},role:'subject_position',
    raw:{basis:'source_geometry',coordinateText:null,geometryText:'source point',precisionText:null,uncertaintyText:'within 80 metres',extentText:null,
      relativeLocation:null,crs:'EPSG:4326',datum:'WGS84',axisOrder:'longitude_latitude'},
    normalized:{crs:'EPSG:4326',geometry:{type:'Point',coordinates:[-8,39]}},sourcePrecision:null,
    positionalUncertainty:{horizontalMetres:80,confidenceLevel:0.95,method:'stated by source'},extent:null,
    normalization:{recipeVersion:'test',software:'test',softwareVersion:'1',operation:'identity',grids:[],warnings:[]},
    unknownReasons:{crs:null,datum:null,axisOrder:null,sourcePrecision:'not stated',positionalUncertainty:null,normalization:null,extent:'not stated'}});
  const rows:CurrentSourceFact[]=[{sequence:1,receivedAt:'2026-11-05T12:00:00Z',fact:name},
    {sequence:2,receivedAt:'2026-11-05T12:01:00Z',fact:{...name,revisionId:randomUUID(),observationId:'position',field:'spatial_observation',value:spatial}}];
  return {rows,input:{key:'climbing_ingest:'+p.sourceId+':'+name.sourceSubjectId,sourceId:p.sourceId,subjectId:name.sourceSubjectId,kind:'BOULDER' as const,parentId:'sector',rows,established:true}};
}
describe('source to canonical record resolution',()=>{
  it('retains raw roped grades and exact source measurements separately from bouldering',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const facts=[['grade','5.10a R'],['grade_system','YDS'],['discipline','trad'],['length','100 ft'],['bolts','2'],['gear','Small cams'],['seriousness','R']];
    const roped=sourceRecordContribution({...input,kind:'ROUTE',rows:facts.map(([field,value],i)=>({...base,sequence:i+1,fact:{...base.fact,subjectKind:'route',field:field!,value,revisionId:randomUUID(),observationId:field!}}))});
    expect(roped.fields.grade).toEqual({system:'YDS',value:'5.10a R'});
    expect(roped.fields.roped).toMatchObject({protectionStyle:'TRAD',lengthMetres:30.48,boltCount:2,gearNotes:'Small cams',seriousness:'R'});
    expect(roped.fields.route).toMatchObject({pitchIds:[],pitchSequenceComplete:false});
  });
  it('reads a roped climb\'s opener, opening date and printed height when the source states no first ascent or length',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const route=(facts:string[][],kind:'ROUTE'|'PITCH'='ROUTE')=>sourceRecordContribution({...input,kind,rows:facts.map(([field,value],i)=>({...base,sequence:i+1,
      fact:{...base.fact,subjectKind:kind.toLowerCase(),field:field!,value,revisionId:randomUUID(),observationId:field!}}))});
    expect(route([['grade','6b+'],['opened_by','Paulo Roxo, Yolanda Safont'],['opened_at','2011'],['height','25 m']]).fields.roped)
      .toMatchObject({firstAscent:'Paulo Roxo, Yolanda Safont, 2011',lengthMetres:25});
    expect(route([['opened_by','Sérgio Bruno']]).fields.roped).toMatchObject({firstAscent:'Sérgio Bruno',lengthMetres:null});
    expect(route([['height','40m']],'PITCH').fields.roped).toMatchObject({lengthMetres:40});
    expect(route([['height','30 metros']]).fields.roped).toMatchObject({lengthMetres:30});
    // An explicit first ascent and a stated length win over the table columns.
    expect(route([['first_ascent','FA: A. Climber 1987'],['opened_by','Someone else'],['length','100 ft'],['height','25 m']]).fields.roped)
      .toMatchObject({firstAscent:'FA: A. Climber 1987',lengthMetres:30.48});
    // An unreadable height is not a length.
    expect(route([['height','alta']]).fields.roped).toMatchObject({lengthMetres:null});
  });

  it('reads a climb\'s printed quality and rock type as characteristics, and only a climb\'s',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const climb=(facts:unknown[][],kind:'ROUTE'|'PITCH'|'PROBLEM'|'SECTOR'='ROUTE')=>sourceRecordContribution({...input,kind,parentId:kind==='SECTOR'?null:'sector',
      rows:facts.map(([field,value],i)=>({...base,sequence:i+1,fact:{...base.fact,subjectKind:kind.toLowerCase(),field:field as string,value,revisionId:randomUUID(),observationId:String(field)+i}}))}).fields.characteristics;
    expect(climb([['quality','3'],['rock_type','Limestone and Marble']])).toEqual([
      {key:'QUALITY',valueSchemaVersion:1,value:{stars:3}},
      {key:'ROCK_TYPE',valueSchemaVersion:1,value:{printed:'Limestone and Marble',rockTypeIds:['limestone','marble']}}]);
    expect(climb([['quality','★★'],['rock_type','Granite']],'PROBLEM')).toEqual([
      {key:'QUALITY',valueSchemaVersion:1,value:{stars:2}},{key:'ROCK_TYPE',valueSchemaVersion:1,value:{printed:'Granite',rockTypeIds:['granite']}}]);
    expect(climb([['quality','0']],'PITCH')).toEqual([{key:'QUALITY',valueSchemaVersion:1,value:{stars:0}}]);
    // Words are a description, not a rating; an empty cell's alternatives give nothing; places keep their prose as evidence.
    expect(climb([['quality','Five-star route.'],['quality',{type:'source_alternatives',value:null,alternatives:[]}]])).toEqual([]);
    expect(climb([['quality','Excelentes vias'],['rock_type','calcário']],'SECTOR')).toEqual([]);
    // A stated characteristic claim wins over the printed cell.
    expect(climb([['quality','2'],['characteristic',{key:'QUALITY',valueSchemaVersion:1,value:{stars:4,outOf:5},schemaVersion:1,evidence:'Legend: five stars'}]]))
      .toEqual([{key:'QUALITY',valueSchemaVersion:1,value:{stars:4,outOf:5}}]);
  });
  it('takes a roped climb\'s protection from all its discipline claims, not only the last one read',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const route=(disciplines:string[])=>sourceRecordContribution({...input,kind:'ROUTE',rows:disciplines.map((d,i)=>({...base,sequence:i+1,
      fact:{...base.fact,subjectKind:'route',field:'climbing_discipline',value:{disciplines:[d]},revisionId:randomUUID(),observationId:'d'+i}}))}).fields.roped;
    expect(route(['trad','multipitch'])).toMatchObject({protectionStyle:'TRAD'});
    expect(route(['multipitch','sport'])).toMatchObject({protectionStyle:'SPORT'});
    expect(route(['sport','multipitch','trad'])).toMatchObject({protectionStyle:'MIXED'});
    expect(route(['mixed','trad'])).toMatchObject({protectionStyle:'MIXED'});
    expect(route(['multipitch'])).toMatchObject({protectionStyle:'UNKNOWN'});
  });
  it('keeps approximate source positions as bounded area evidence, never precise object labels',()=>{
    const {input}=fixture(),contribution=sourceRecordContribution(input),support=learningSupport(contribution.fields);
    expect(contribution.fields.spatial).toMatchObject({precision:'APPROXIMATE',horizontalUncertaintyMetres:80});
    expect(support.object.eligible).toBe(false);expect(support.area).toMatchObject({eligible:true,region:{type:'POSITION_UNCERTAINTY',radiusMetres:80}});
    expect(contribution.fields.media).toEqual([]);
  });
  it('does not turn a display outline or a moved display point into measurement evidence',()=>{
    const {input}=fixture();
    const display={point:{type:'Point' as const,coordinates:[-8.01,39] as [number,number]},
      footprint:{type:'Polygon' as const,coordinates:[[[-8.02,38.99],[-7.99,38.99],[-7.99,39.01],[-8.02,38.99]]] as [number,number][][]}};
    const contribution=sourceRecordContribution({...input,display});
    expect(contribution.fields.spatial.horizontalUncertaintyMetres).toBe(null);
    expect(contribution.fields.establishment[0]).toMatchObject({position:{type:'Point',coordinates:[-8,39]},containingArea:null});
    expect(learningSupport(contribution.fields).area.eligible).toBe(false);
  });
  it('gives a problem the number the guide prints beside it, and only a problem',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const labelled=[...rows,{...base,sequence:3,fact:{...base.fact,field:'source_label',value:'4',revisionId:randomUUID(),observationId:'label'}}];
    expect(sourceRecordContribution({...input,kind:'PROBLEM',rows:labelled}).fields.printedLabel).toBe('4');
    expect(sourceRecordContribution({...input,kind:'PROBLEM'}).fields.printedLabel).toBeNull();
    expect(sourceRecordContribution({...input,rows:labelled}).fields).not.toHaveProperty('printedLabel');
  });
  it('uses current scalar claims, keeps all claim identities and normalizes retained editor characteristics',()=>{
    const {input,rows}=fixture(),base=rows[0]!;
    const extra=(field:string,value:unknown,sequence:number)=>({...base,sequence,fact:{...base.fact,field,value,revisionId:randomUUID(),observationId:field+sequence}});
    const contribution=sourceRecordContribution({...input,kind:'PROBLEM',parentId:'boulder',rows:[...rows,
      extra('grade','6B',3),extra('grade',{alternatives:['6B','6C']},4),extra('description','Printed description',5),
      extra('characteristic:HIGHBALL',{key:'HIGHBALL',valueSchemaVersion:1,payload:{heightMetres:6},source:'FIELD'},6)]});
    expect(contribution.fields.grade).toEqual({system:'UNSPECIFIED',value:'6B'});
    expect(contribution.fields.description).toBe('Printed description');expect(contribution.claimIds).toHaveLength(6);
    expect(contribution.fields.characteristics).toEqual([{key:'HIGHBALL',valueSchemaVersion:1,value:{heightMetres:6}}]);
  });
  it('uses source-stated bouldering-area evidence and withdraws that meaning when its discipline claim changes',()=>{
    const {input,rows}=fixture(),spatial=SourceSpatialObservationV1Schema.parse(rows[1]!.fact.value);
    const polygon={type:'Polygon' as const,coordinates:[[[-8,39],[-7.999,39],[-7.999,39.001],[-8,39]]] as [number,number][][]};
    spatial.subject.kind='sector';spatial.role='boundary';spatial.normalized!.geometry=polygon;
    rows.forEach(row=>row.fact.subjectKind='sector');rows[1]!.fact.value=spatial;
    rows.push({...rows[0]!,sequence:3,fact:{...rows[0]!.fact,field:'climbing_discipline',value:{disciplines:['bouldering']}}});
    const values=()=>sourceRecordContribution({...input,kind:'SECTOR',parentId:null}).fields;
    expect(learningSupport(values())).toMatchObject({object:{eligible:false},area:{eligible:true,region:{type:'STATED_AREA',polygon}}});
    rows[2]!.fact.value={disciplines:['trad']};expect(learningSupport(values()).area.eligible).toBe(false);
  });
  it('resolves retained development problem and parking values without turning access into climbing evidence',()=>{
    const {input,rows}=fixture();rows[0]!.fact.field='climbing_problem';rows[0]!.fact.value={name:'Field problem',description:'Sit start',gradeValue:'6B',gradeSystem:'FONT'};
    const problem=sourceRecordContribution({...input,kind:'PROBLEM',rows:rows.slice(0,1)}).fields;
    expect(problem).toMatchObject({name:'Field problem',description:'Sit start',grade:{system:'FONT',value:'6B'}});
    rows[0]!.fact.subjectKind='parking';rows[0]!.fact.field='access_context';rows[0]!.fact.value={name:'Bridge parking',notes:'By the bridge',placeSourceId:'sector'};
    const spatial=SourceSpatialObservationV1Schema.parse(rows[1]!.fact.value);spatial.subject.kind='parking';spatial.role='parking';
    rows[1]!.fact.subjectKind='parking';rows[1]!.fact.value=spatial;
    const parking=sourceRecordContribution({...input,kind:'PARKING'}).fields;
    expect(parking).toMatchObject({name:'Bridge parking',description:'By the bridge',spatial:{point:{coordinates:[-8,39]}}});
    expect(learningSupport(parking)).toMatchObject({object:{eligible:false},area:{eligible:false}});
  });
});
