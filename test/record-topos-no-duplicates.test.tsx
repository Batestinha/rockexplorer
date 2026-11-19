import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {RecordDetails} from '../src/RecordDetails.js';
import {topoListedClimbIds} from '../src/PublishedTopos.js';

// Cova do Tritão, 2026-11-19: the Topos section listed its three routes, then the topo's legend listed them again.
const sha='a'.repeat(64);
const topo={id:'photo',kind:'PHOTO',status:'READY',sha256:sha,problemIds:['filhos','esquina','projecto'],provider:'ROCKINGEST'};
const child=(id:string,name:string,grade:string|null=null)=>({id,kind:'ROUTE',name,grade,roped:{protectionStyle:'SPORT'}});
const view=(media:unknown[],children:unknown[])=>({record:{id:'cova',kind:'CLIFF',name:'Cova do Tritão',media:[],sources:[],characteristics:[],information:[],
  description:'',spatial:{point:null},ratings:null,roped:null,route:null,pitch:null,cliff:null,gradeConversion:null},
  media,children,ancestors:[],access:[],credits:[],counts:{climbs:3,pitches:0},possibleDuplicates:[],unresolvedSourceFields:[],walks:{}}) as never;
const occurrences=(html:string,name:string)=>html.split(name).length-1;

describe('a place lists each climb once on its Topos section, in either app',()=>{
  it('leaves climbs a topo lists in its legend out of the list above it',()=>{
    const children=[child('filhos','Filhos da trovoada','7b'),child('esquina','Esquina do ciclista'),child('projecto','Projecto tritão (proj.)')];
    const html=renderToStaticMarkup(<RecordDetails view={view([topo],children)} section="climbing" imageUrl={()=>'/topo.png'}/>);
    for(const name of ['Filhos da trovoada','Esquina do ciclista','Projecto tritão (proj.)'])expect(occurrences(html,name)).toBe(1);
    expect(html).not.toContain('Not on a topo');
  });
  it('keeps climbs no topo lists under their own heading, and lists everything when there is no topo',()=>{
    const children=[child('filhos','Filhos da trovoada','7b'),child('esquina','Esquina do ciclista'),child('projecto','Projecto tritão (proj.)'),child('nova','Via nova')];
    const html=renderToStaticMarkup(<RecordDetails view={view([topo],children)} section="climbing" imageUrl={()=>'/topo.png'}/>);
    expect(occurrences(html,'Via nova')).toBe(1);expect(html).toContain('Not on a topo');expect(occurrences(html,'Filhos da trovoada')).toBe(1);
    const bare=renderToStaticMarkup(<RecordDetails view={view([],children)} section="climbing" imageUrl={()=>undefined}/>);
    expect(occurrences(bare,'Filhos da trovoada')).toBe(1);expect(bare).not.toContain('Not on a topo');
  });
  it('names the same climbs the legend binds: publication climbs, otherwise the photo’s named climbs',()=>{
    expect([...topoListedClimbIds([topo] as never)]).toEqual(['filhos','esquina','projecto']);
    const published={...topo,kind:'TOPO',id:'topo',provider:'ROCKDEV',publication:{expectedClimbIds:['filhos'],photoSha256:sha,originalSha256:sha}};
    expect([...topoListedClimbIds([published] as never)]).toEqual(['filhos']);
  });
});
