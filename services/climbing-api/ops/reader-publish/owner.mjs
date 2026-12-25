// RockExplorer owner extension. Run from the pinned climbing API workspace.
// Only a Platform-authorized, exact single-guide revision may cross this socket.
import {createHash} from 'node:crypto'
import {readFileSync, chmodSync, unlinkSync, lstatSync} from 'node:fs'
import {createServer} from 'node:http'
import {isDeepStrictEqual} from 'node:util'
import {fileURLToPath} from 'node:url'
import pg from 'pg'
import {z} from 'zod'
import {ClimbingStore} from './services/climbing-api/dist/store.js'
import {PlatformSourceApproval} from './services/climbing-api/dist/source-authorization.js'
import {ContributionSchema} from './dist/climbing/record-state.js'
const sha = s => createHash('sha256').update(s).digest('hex')
const hex=z.string().regex(/^[a-f0-9]{64}$/), id=z.string().uuid()
const text=n=>z.string().max(n).refine(s=>s===s.trim()&&!/[\x00-\x1f]/u.test(s))
const row=z.object({
  contract:z.literal('rocksuite.reviewed-guide-entry.v1'), entry:text(1000), sourceSha256:hex,
  revision:z.number().int().positive().safe(), evidence:hex, climbId:id, revisionId:id,
  operation:z.literal('UPSERT'), idempotencyKey:id, kind:z.enum(['PROBLEM','ROUTE']),
  name:text(240),guide:text(500),grade:z.object({system:z.enum(['Font','French','V']),value:text(80)}).strict(),
  locationHint:text(4000),printedLabel:text(100)
}).strict()
class Conflict extends Error {}
function check(ok) { if(!ok) throw new Conflict('Incompatible guide revision') }

export function envelope(raw) {
  const {payload,grant:g}=z.object({payload:z.string().max(20000),grant:z.object({
    id, schemaVersion:z.literal(1),contract:z.literal('platform.approved-delivery.v1'),
    applicationKey:z.literal('climbing-ingest'),destination:z.literal('rockdb'),
    approvingUserId:id,payloadSha256:hex,idempotencyKey:id
  }).strict()}).strict().parse(raw)
  const p=row.parse(JSON.parse(payload))
  check(p.name && p.grade.value && p.entry && p.guide && sha(payload)===g.payloadSha256 &&
        p.idempotencyKey===g.idempotencyKey)
  return {p,g}
}

// Existing entries keep their exact canonical placement, photos, lines and all
// other contributions. A new source location is a text hint, never a GPS fix.
export function claimFor(p, indexed, state) {
  let fields, revision, key
  if (indexed) check(indexed.id===p.climbId && indexed.sha256===p.sourceSha256 && indexed.kind===p.kind)
  if (state) {
    check(!state.createdByHuman && !state.pendingUpdate && !state.reviewHold &&
      !state.pendingCompletion && state.record.review!=='PENDING' && !state.record.obsolete &&
      state.record.stage!=='ARCHIVED' && state.record.kind===p.kind)
    key=indexed?'guide_index:'+p.climbId:'reviewed_guide:'+p.climbId
    const base=state.contributions.find(c=>c.key===key)
    check(base && !base.withdrawn && !base.unverified && base.fields.kind===p.kind &&
      !Object.hasOwn(state.corrections,'name') && !Object.hasOwn(state.corrections,'grade'))
    if (indexed && base.revision===1) check(base.claimIds.includes(indexed.evidence))
    else check(base.claimIds.includes(p.sourceSha256) && base.claimIds.includes(sha(p.entry)))
    check(p.revision+1 > base.revision)
    revision=p.revision+1
    fields={...base.fields,name:p.name,grade:p.grade}
  } else {
    check(!indexed)
    revision=p.revision+1
    key='reviewed_guide:'+p.climbId
    fields={kind:p.kind,name:p.name,grade:p.grade,parentId:null,description:'',
      visibility:'PUBLIC',stage:'DEVELOPMENT_STARTED',generated:false,
      ...(p.printedLabel && p.printedLabel.length<=24?{printedLabel:p.printedLabel}:{}),
      spatial:{point:null,footprint:null,precision:'UNKNOWN',horizontalUncertaintyMetres:null,evidenceIds:[]},
      sectorId:null,sectorIds:[],parkingId:null,segmentIds:[],line:null,media:[],characteristics:[],establishment:[],
      sources:[{sourceId:p.climbId,subjectId:p.climbId,title:p.guide,guide:p.guide,kind:'file',url:null}],
      climb:{schemaVersion:1,sectorId:null,areaId:null,regionId:null,rockId:null,routeId:null,
        ...(p.locationHint?{locationHint:{description:p.locationHint,evidenceIds:[p.evidence]}}:{}),
        omissions:[],drawings:[],processing:['sector','area','region','location','photograph','line','access','container_maps']
          .map(element=>({element,status:'PENDING',key:sha(p.climbId+element),
            reason:'Guide entry. This field still needs source assessment.'}))}}
  }
  return ContributionSchema.parse({key,fields,revision,withdrawn:false,
    claimIds:[p.sourceSha256,sha(p.entry),p.evidence]})
}

const actor='service:rockingest'
async function receipt(db,p,g) {
  const {rows}=await db.query(`SELECT sequence::text AS through,decision_id,actor,created_at
    FROM climbing.changes WHERE record_id=$1 AND mutation_id=$2 LIMIT 2`,[p.climbId,p.idempotencyKey])
  if(!rows.length) return null
  check(rows.length===1 && rows[0].actor===actor && rows[0].decision_id===g.id)
  return {schemaVersion:1,contract:'rocksuite.climb-receipt.v1',complete:true,
    id:p.idempotencyKey,idempotencyKey:p.idempotencyKey,payloadSha256:g.payloadSha256,
    revision:p.revision,revisionId:p.revisionId,operation:p.operation,climbId:p.climbId,
    through:rows[0].through,receivedAt:rows[0].created_at.toISOString()}
}

export async function publish(raw,{pool,store,authority,index}) {
  const {p,g}=envelope(raw)
  const verify=async()=>{
    const result=await authority.verifyReference('rockingest',{authorizationId:g.id,
      approvingUserId:g.approvingUserId,payloadSha256:g.payloadSha256,idempotencyKey:g.idempotencyKey})
    check(result.authorizationId===g.id && result.actorId===g.approvingUserId)
  }
  await verify()
  const db=await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('climbing:write',0))")
    const prior=await receipt(db,p,g)
    if(prior) {await db.query('ROLLBACK'); return prior}
    const snapshot=await store.sourceSnapshot(db)
    const indexed=index.get(p.entry)
    const target=snapshot.states.get(p.climbId)
    check(!snapshot.aliases.has(p.climbId) || snapshot.aliases.get(p.climbId)===p.climbId)
    const claim=claimFor(p,indexed,target)
    if(!target) {
      for(const {record:r} of snapshot.states.values()) {
        if(r.kind!==p.kind || r.stage==='ARCHIVED') continue
        check(!(r.name.toLowerCase()===p.name.toLowerCase() && r.sources.some(s=>s.guide===p.guide)
              && (r.climb?.locationHint?.description||'')===p.locationHint))
      }
    }
    await store.projectSources(db,{id:actor,decisionId:g.id},p.idempotencyKey,
        [{id:p.climbId,contribution:claim,aliases:[]}],snapshot)
    const result=await receipt(db,p,g)
    check(result)
    const saved=(await db.query('SELECT state FROM climbing.records WHERE id=$1',[p.climbId])).rows[0].state
    check(saved.record.stage!=='ARCHIVED' && saved.record.review!=='PENDING' &&
        saved.contributions.some(c=>isDeepStrictEqual(c,claim)))
    await verify()
    await db.query('COMMIT')
    return result
  } catch(e) {await db.query('ROLLBACK').catch(()=>{}); throw e}
  finally {db.release()}
}

async function start() {
  const file=path=>readFileSync(path,'utf8').trim()
  const bytes=readFileSync('/index.json')
  check(sha(bytes)===process.env.INDEX_SHA)
  const index=new Map(JSON.parse(bytes).climbs.map(r=>[r.key,r]))
  const pool=new pg.Pool({connectionString:file('/run/secrets/api-database-url'), max:2,
    connectionTimeoutMillis:2400,idleTimeoutMillis:15000,
    options:'-c jit=off -c statement_timeout=15000 -c lock_timeout=1500 -c idle_in_transaction_session_timeout=30000'})
  pool.on('error',()=>console.error('owner database unavailable'))
  const authority=new PlatformSourceApproval(process.env.CLIMBING_PLATFORM_ORIGIN,file('/run/secrets/platform-token'))
  const store=new ClimbingStore(pool)
  const socket='/channel/publish.sock'
  const ready=async()=>check((await pool.query('SELECT active FROM climbing.contract_activation WHERE version=2')).rows[0]?.active)
  await ready()
  const server=createServer({requestTimeout:5000,headersTimeout:4000},async(req,res)=>{
    const respond=(status,obj)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
    try {
      if(req.method==='GET' && req.url==='/ready') {await ready();return respond(200,{ready:true})}
      check(req.method==='POST' && req.url==='/publish' && req.headers['content-type']==='application/json')
      const chunks=[]
      let size=0
      for await(const chunk of req){size+=chunk.length;check(size<=65536);chunks.push(chunk)}
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      respond(200,await publish(body,{pool,store,authority,index}))
    } catch(e) {
      const status=e instanceof Conflict?409:e instanceof z.ZodError || e instanceof SyntaxError?400:e.status===403?403:503
      console.warn('review delivery refused',status,e.constructor.name)
      respond(status,{error:'delivery_unavailable'})
    }
  })
  if(lstatSync(socket,{throwIfNoEntry:false})?.isSocket()) unlinkSync(socket)
  process.umask(0o117)
  server.listen(socket,()=>chmodSync(socket,0o660))
  process.once('SIGTERM',()=>server.close(()=>pool.end()))
}
if (process.argv[1]===fileURLToPath(import.meta.url)) start().catch(e=>{console.error('start failed',e.constructor.name,e.code);process.exit(1)})
