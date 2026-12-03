import {INFORMATION_FIELDS,INFORMATION_SUBJECTS} from './record-information.js';

/** JSON Schema cannot compare sibling values or enforce identity uniqueness.
 * Producers interpret these owner-controlled rules after JSON validation.
 * Paths use dot-separated property names and [] for each array member. */
export const INFORMATION_CONTRACT={schemaVersion:1,contract:'rockexplorer.information.v1',
  appliesTo:INFORMATION_SUBJECTS,
  rules:[
    {schema:'characteristic',when:{key:'DRYING_TIME'},path:'value.observations[]',operation:'ordered',lower:'minimumHours',upper:'maximumHours'},
    ...INFORMATION_FIELDS.map(field=>({schema:'record_information',path:field,operation:'uniqueBy',field:'id'})),
    {schema:'record_information',path:'accessRules[]',operation:'ordered',lower:'validFrom',upper:'validUntil'},
    {schema:'record_information',path:'history[]',operation:'ordered',lower:'from',upper:'until'},
    ...['accessRules[].validFrom','accessRules[].validUntil','history[].from','history[].until'].map(path=>({schema:'record_information',path,operation:'calendarDate'})),
    ...['accessRules[].recurrence.start','accessRules[].recurrence.end'].map(path=>({schema:'record_information',path,operation:'monthDay'})),
  ],
  references:{canonicalRelatedClimb:{field:'relatedClimbId',kinds:['PROBLEM'],samePhysicalRock:true,notSelf:true},
    sourceRelatedClimb:{field:'relatedSourceSubjectId',sameSource:true,resolveBeforeDelivery:true,unresolved:'RETAIN_NARRATIVE'},
    belay:{field:'belayId',owner:'ROUTE_OR_PITCH_OWNING_ROUTE'}},
  unknowns:'OMIT_OPTIONAL_VALUES',propagation:'DIRECT_ONLY',conflicts:'PRESERVE_SEPARATE_OBSERVATIONS',
} as const;

const drying=(minimumHours=48,maximumHours=72)=>({key:'DRYING_TIME',schemaVersion:1,evidence:'Guide',valueSchemaVersion:1,
  value:{observations:[{text:'2 or 3 days.',minimumHours,maximumHours}]}});
const rule={id:'seasonal-closure',kind:'CLOSURE',text:'Closed for nesting.',recurrence:{start:'01-01',end:'07-14'}};
const info=(field:string,entries:unknown[])=>({schemaVersion:1,[field]:entries});
export const INFORMATION_PARITY_FIXTURES=[
  {name:'qualified drying range',kind:'SECTOR',field:'characteristic',value:drying(),valid:true},
  {name:'reversed drying range',kind:'SECTOR',field:'characteristic',value:drying(72,48),valid:false},
  {name:'collective drying is not climb rating',kind:'PROBLEM',field:'characteristic',value:drying(),valid:false},
  {name:'text-only estimate',kind:'BOULDER',field:'characteristic',value:{...drying(),value:{observations:[{text:'Slow to dry in winter.'}]}},valid:true},
  {name:'source finish reference',kind:'PROBLEM',field:'characteristic',value:{schemaVersion:1,evidence:'Guide',key:'FINISH_RULE',valueSchemaVersion:1,value:{observations:[{text:'Finish as problem 4.',relatedSourceSubjectId:'problem-4'}]}},valid:true},
  {name:'canonical id is not a source reference',kind:'PROBLEM',field:'characteristic',value:{schemaVersion:1,evidence:'Guide',key:'FINISH_RULE',valueSchemaVersion:1,value:{observations:[{text:'Finish as problem 4.',relatedClimbId:'problem-4'}]}},valid:false},
  {name:'annual closure',kind:'SECTOR',field:'record_information',value:info('accessRules',[rule]),valid:true},
  {name:'annual closure crossing new year',kind:'SECTOR',field:'record_information',value:info('accessRules',[{...rule,recurrence:{start:'11-01',end:'03-01'}}]),valid:true},
  {name:'impossible recurring date',kind:'SECTOR',field:'record_information',value:info('accessRules',[{...rule,recurrence:{start:'02-30',end:'07-14'}}]),valid:false},
  {name:'duplicate entry identity',kind:'SECTOR',field:'record_information',value:info('accessRules',[rule,rule]),valid:false},
  {name:'capacity is distinct from closure',kind:'SECTOR',field:'record_information',value:info('accessRules',[{...rule,capacity:{maximum:4,unit:'CLIMBERS_PER_SECTOR'}}]),valid:false},
  {name:'seasonal sector capacity',kind:'SECTOR',field:'record_information',value:info('accessRules',[{...rule,kind:'CAPACITY_LIMIT',capacity:{maximum:4,unit:'CLIMBERS_PER_SECTOR'}}]),valid:true},
  {name:'reversed validity',kind:'SECTOR',field:'record_information',value:info('accessRules',[{...rule,validFrom:'2026-07-15',validUntil:'2026-01-01'}]),valid:false},
  {name:'approximate rebolting history',kind:'ROUTE',field:'record_information',value:info('history',[{id:'rebolting',kind:'REBOLTED',text:'Titanium 2021–25, LF LS.',dateText:'2021–25',material:'Titanium',people:['LF','LS']}]),valid:true},
  {name:'boulder problem first ascent',kind:'PROBLEM',field:'record_information',value:info('history',[{id:'fa',kind:'FIRST_ASCENT',text:'FA: climber.',people:['climber']}]),valid:true},
  {name:'history has climb ownership',kind:'AREA',field:'record_information',value:info('history',[{id:'fa',kind:'FIRST_ASCENT',text:'FA: climber.'}]),valid:false},
  {name:'dated condition without installation inference',kind:'PITCH',field:'record_information',value:info('equipment',[{id:'bolts',component:'BOLTS',text:'Good.',condition:'GOOD'}]),valid:true},
  {name:'equipment narrative without inferred component',kind:'ROUTE',field:'record_information',value:info('equipment',[{id:'equipment',text:'Equipment was in good condition in 2021.',sourceDate:'2021'}]),valid:true},
  {name:'boulder descent',kind:'BOULDER',field:'record_information',value:info('descents',[{id:'descent',kind:'DOWNCLIMB',text:'Destrepe pela placa do lado direito.'}]),valid:true},
  {name:'descent narrative without inferred mode',kind:'BOULDER',field:'record_information',value:info('descents',[{id:'descent',text:'Descent on the right.'}]),valid:true},
  {name:'descent is not parking information',kind:'PARKING',field:'record_information',value:info('descents',[{id:'descent',kind:'DOWNCLIMB',text:'Destrepe pela placa do lado direito.'}]),valid:false},
  {name:'printed route style and type are separate statements',kind:'ROUTE',field:'record_information',
    value:info('classifications',[{id:'style',kind:'STYLE',text:'Adventure'},{id:'type',kind:'TYPE',text:'Multipitch'}]),valid:true},
  {name:'printed boulder style',kind:'PROBLEM',field:'record_information',
    value:info('classifications',[{id:'style',kind:'STYLE',text:'Boulder'}]),valid:true},
  {name:'climb classifications do not apply to sectors',kind:'SECTOR',field:'record_information',
    value:info('classifications',[{id:'style',kind:'STYLE',text:'Aid'}]),valid:false},
  {name:'classification cannot assert protection',kind:'ROUTE',field:'record_information',
    value:info('classifications',[{id:'style',kind:'STYLE',text:'Adventure',protectionStyle:'TRAD'}]),valid:false},
  {name:'distinct printed table and caption grades stay literal',kind:'ROUTE',field:'record_information',
    value:info('gradeReadings',[{id:'table',kind:'TABLE',text:'V+V+, 6c+?/A0, 6a?'},
      {id:'caption',kind:'PHOTO_CAPTION',text:'V+, 6c+?/A0, 6a?'}]),valid:true},
  {name:'literal unknown grade is a printed reading',kind:'PROBLEM',field:'record_information',
    value:info('gradeReadings',[{id:'unknown',kind:'TABLE',text:'?'}]),valid:true},
  {name:'grade readings require a climb',kind:'SECTOR',field:'record_information',
    value:info('gradeReadings',[{id:'reading',kind:'TABLE',text:'6a'}]),valid:false},
  {name:'a printed grade cannot assert normalized difficulty',kind:'ROUTE',field:'record_information',
    value:info('gradeReadings',[{id:'table',kind:'TABLE',text:'?',grade:{system:'French',value:'6a'}}]),valid:false},
  {name:'impossible dated event',kind:'ROUTE',field:'record_information',value:info('history',[{id:'event',kind:'OPENED',text:'Opened.',from:'2025-02-29'}]),valid:false},
  {name:'landing rating remains unchanged',kind:'PROBLEM',field:'characteristic',value:{schemaVersion:1,evidence:'Guide',key:'LANDING',valueSchemaVersion:1,value:{stars:2}},valid:true},
  {name:'no landing narrative extension',kind:'PROBLEM',field:'characteristic',value:{schemaVersion:1,evidence:'Guide',key:'LANDING',valueSchemaVersion:1,value:{stars:2,terrain:'rocks'}},valid:false},
] as const;
