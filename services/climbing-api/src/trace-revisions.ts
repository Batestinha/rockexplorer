import type {PoolClient} from 'pg';
import {canonicalHash} from './canonical-hash.js';

type Trace={
  version:string;parent:string;
  lines:{climbId:string;parent?:string;revision:number}[];
  coverage?:{claims:{id:string;parent:string;revision:number}[]};
};
type Binding={id:string;from:number;to:number};
type Link={from:number;to:number};

// Only called for committed owner editions in the same snapshot as the
// projected records. Keep the approved revisions (including missing lines)
// intact. Neither a client field nor an earlier verification is a link.
export async function traceRevisionLinks(client:PoolClient,records:readonly {id:string;revision:number}[],traces:Trace[]){
  const current=new Map(records.map(r=>[r.id,r.revision]));
  const changed=new Map<string,Binding[]>(),subjects=new Map<string,Set<string>>();
  const ranges=new Map<string,Binding>();
  for(const trace of traces){
    if(!Array.isArray(trace.lines)||(trace.coverage&&!Array.isArray(trace.coverage.claims)))continue;
    const claims=trace.coverage?.claims??trace.lines.map(l=>({id:l.climbId,revision:l.revision,parent:l.parent??trace.parent}));
    const drift:Binding[]=[];
    for(const {id,revision:from} of claims){
      const to=current.get(id);
      if(to!==undefined&&Number.isSafeInteger(from)&&from>0&&from<to){
        drift.push({id,from,to});
        if(from<(ranges.get(id)?.from??Infinity))ranges.set(id,{id,from,to});
      }
    }
    if(!drift.length)continue;
    changed.set(trace.version,drift);
    subjects.set(trace.version,new Set(claims.flatMap(c=>[c.id,c.parent])));
  }
  const links=new Map<string,Map<string,Link>>();
  if(!ranges.size)return links;

  // Check all participants, including unchanged holders and missing claims,
  // before bridging any revision of an edition.
  const ids=[...new Set([...subjects.values()].flatMap(set=>[...set]))];
  const eligible=await client.query(`SELECT id FROM climbing.records WHERE id=ANY($1::text[])
    AND state#>>'{record,visibility}'='PUBLIC' AND state#>>'{record,stage}'<>'ARCHIVED'
    AND state#>>'{record,review}' IS DISTINCT FROM 'PENDING'
    AND state#>>'{record,obsolete}' IS NULL AND state->>'createdByHuman'='false'
    AND NOT state ?| ARRAY['reviewHold','pendingUpdate','pendingCompletion','pendingCorrections','routeHistory']
    AND climbing.record_audiences(id) && ARRAY['PUBLIC']::text[]`,[ids]);
  const safe=new Set(eligible.rows.map(r=>r.id));

  // One indexed range per changed climb. Compare every adjacent pair of
  // complete states, not just endpoints (including change-then-revert).
  // Only service AMENDs with the corresponding signed description action
  // may differ in prose, its correction and the canonical revision.
  const steps=await client.query(`WITH wanted AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS w(id text,"from" bigint,"to" bigint)
  ), verified AS (
    SELECT w.id,c.revision,c.mutation_id
    FROM wanted w JOIN climbing.records r ON r.id=w.id AND r.revision=w."to"
    JOIN climbing.changes c ON c.record_id=w.id AND c.revision>w."from" AND c.revision<=w."to"
    JOIN climbing.changes b ON b.record_id=w.id AND b.revision=c.revision-1
    JOIN climbing.mutations m ON m.actor=c.actor AND m.mutation_id=c.mutation_id
    CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(m.request#>'{p,plan,actions}')='array'
      THEN m.request#>'{p,plan,actions}' END actions) plan
    CROSS JOIN LATERAL jsonb_array_elements(plan.actions) WITH ORDINALITY a(action,n)
    CROSS JOIN LATERAL (SELECT m.request#>'{p,edits}'->(n::int-1) edit) e
    WHERE c.actor='service:rockingest' AND c.operation='EDIT'
      AND m.request#>>'{grant,contract}'='platform.guide-revision.v1'
      AND m.request#>>'{grant,sector}'=m.request#>>'{p,plan,sectorId}'
      AND m.request#>>'{grant,importer}'=m.request#>>'{p,importer}'
      AND m.request#>>'{grant,actions}'=jsonb_array_length(plan.actions)::text
      AND m.request#>>'{grant,id}'=c.decision_id AND m.request#>>'{grant,manifest}'=m.request_sha256
      AND m.request#>>'{grant,kind}'='SERVICE' AND m.request#>>'{grant,operation}'='AMEND'
      AND m.request#>>'{grant,destination}'='rockdb' AND m.request#>>'{grant,request}'=c.mutation_id::text
      AND m.request#>>'{grant,scope}'=m.request#>>'{p,scope}' AND m.request#>>'{grant,original}'=m.request#>>'{p,original}'
      AND m.request#>>'{p,contract}'='rockingest.guide-revision.v1' AND m.request#>>'{p,operation}'='AMEND'
      AND m.request#>>'{p,request}'=c.mutation_id::text AND m.request#>>'{p,plan,subject}'='climbing'
      AND m.response->'complete'='true'::jsonb AND m.response->>'payloadSha256'=m.request_sha256
      AND m.response->>'id'=c.mutation_id::text AND m.response->'actions'=m.request#>'{p,plan,actions}'
      AND action->>'recordId'=w.id AND action->>'revision'=b.revision::text
      AND action->>'finding'=edit->>'finding' AND edit->>'field'='description'
      AND edit->>'value'=c.state#>>'{record,description}' AND edit->>'value'=c.state#>>'{corrections,description}'
      AND b.state#>>'{record,id}'=w.id AND b.state#>>'{record,revision}'=b.revision::text
      AND c.state#>>'{record,revision}'=c.revision::text AND (c.revision<w."to" OR c.state=r.state)
      AND (b.state #- '{record,revision}' #- '{record,description}' #- '{corrections,description}')
        = (c.state #- '{record,revision}' #- '{record,description}' #- '{corrections,description}')
  ), batches AS (
    SELECT mutation_id,jsonb_agg(jsonb_build_array(id,revision)) revisions FROM verified GROUP BY mutation_id
  ) SELECT b.revisions,m.request_sha256,m.request->'p' payload
    FROM batches b JOIN climbing.mutations m USING(mutation_id) WHERE m.actor='service:rockingest'`,
    [JSON.stringify([...ranges.values()])]);
  const proved=new Map<string,Set<number>>();
  for(const {revisions,payload,request_sha256} of steps.rows){
    if(canonicalHash(payload)!==request_sha256)continue;
    for(const [id,revision] of revisions){
      const chain=proved.get(id)??new Set<number>();
      chain.add(revision);
      proved.set(id,chain);
    }
  }
  for(const [version,bindings] of changed){
    if(![...subjects.get(version)!].every(id=>safe.has(id)))continue;
    const accepted=new Map<string,Link>();
    for(const {id,from,to} of bindings){
      const revisions=proved.get(id);
      if(!revisions||revisions.size<to-from)continue;
      let revision=to;
      while(revision>from&&revisions.has(revision))revision--;
      if(revision===from)accepted.set(id,{from,to});
    }
    links.set(version,accepted);
  }
  return links;
}
