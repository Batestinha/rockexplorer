import { BodyText, Button, Descriptions, Heading, Space, Tag } from "@topomare/ui";
import type {ReactNode} from 'react';

import {RopedClimbSchema,RouteStructureSchema,CliffDetailsSchema} from './climbing/roped-model.js';
import {RouteGradeConversionSchema} from './climbing/route-grades.js';
import {statedGradeText} from './climbing/route-grade-table.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {RopedSymbol} from './RopedSymbol.js';
import {UnverifiedTag} from './UnverifiedPresentation.js';
import {VerificationSchema,fieldVerification} from './climbing/unverified.js';

type Item={id:string;kind:string;name:string;details:Record<string,unknown>};
/** Which reading each shown measurement is, for its unverified mark. */
const MARKED:Record<string,['roped'|'cliff',string]>={style:['roped','protectionStyle'],length:['roped','lengthMetres'],bolts:['roped','boltCount'],quickdraws:['roped','quickdrawCount'],rope:['roped','ropeLengthMetres'],gear:['roped','gearNotes'],fa:['roped','firstAscent'],obligatory:['roped','obligatoryGrade'],aid:['roped','aidGrade'],seriousness:['roped','seriousness'],height:['cliff','heightMetres'],aspect:['cliff','aspectDegrees'],notes:['cliff','notes']};
/** The same measurements, pitch order and source-grade explanation in editor,
 * viewer, saved collections and offline downloads. Null is never zero. */
export function RopedDetails({item,related=[],onSelect,section='all'}:{item:Item;related?:readonly Item[];onSelect?:(id:string)=>void;section?:'all'|'climbing'}){
 const {t}=useExplorerLanguage(),roped=RopedClimbSchema.safeParse(item.details.roped).data,
 route=RouteStructureSchema.safeParse(item.details.route).data,cliff=CliffDetailsSchema.safeParse(item.details.cliff).data,
 conversion=RouteGradeConversionSchema.safeParse(item.details.gradeConversion).data;
 if(!['CLIFF','ROUTE','PITCH'].includes(item.kind))return null;
 const verification=VerificationSchema.safeParse(item.details.verification).data;
 // A marked reading carries "Unverified" beside its value (unverified readings, 2.6.0).
 const mark=(field:'roped'|'cliff',key:string)=><UnverifiedTag entry={fieldVerification({verification},field,key)}/>;
  // The first ascent stands with the ascent history in Details (AscentHistory); "all" (collections, offline) keeps it here.
 const byId=new Map(related.map(r=>[r.id,r])),metres=(v:unknown)=>typeof v==='number'?`${v} m`:t('Not recorded');
 const fields=([...(roped?[{key:'style',label:t('Protection'),children:<Space><RopedSymbol protectionStyle={roped.protectionStyle}/>{t({SPORT:'Sport',TRAD:'Traditional',MIXED:'Mixed protection',UNKNOWN:'Not recorded'}[roped.protectionStyle])}</Space>},
  {key:'length',label:t('Length'),children:metres(item.details.lengthMetres??roped.lengthMetres)},
  {key:'bolts',label:t('Bolts'),children:roped.boltCount??t('Not recorded')},
  ...(typeof roped.quickdrawCount==='number'?[{key:'quickdraws',label:t('Quickdraws'),children:roped.quickdrawCount}]:[]),
  ...(typeof roped.ropeLengthMetres==='number'?[{key:'rope',label:t('Rope length'),children:metres(roped.ropeLengthMetres)}]:[]),
  {key:'gear',label:t('Gear'),children:roped.gearNotes||t('Not recorded')},
  ...(section==='all'?[{key:'fa',label:t('First ascent'),children:roped.firstAscent||t('Not recorded')}]:[]),
  ...(roped.obligatoryGrade?[{key:'obligatory',label:t('Obligatory grade'),children:statedGradeText(roped.obligatoryGrade,t)}]:[]),
  ...(roped.aidGrade?[{key:'aid',label:t('Aid grade'),children:roped.aidGrade}]:[]),
  ...(roped.seriousness?[{key:'seriousness',label:t('Seriousness / commitment'),children:roped.seriousness}]:[])]:[]),
  ...(cliff?[{key:'height',label:t('Height'),children:metres(cliff.heightMetres)},
   {key:'aspect',label:t('Aspect'),children:cliff.aspectDegrees===null?t('Not recorded'):`${cliff.aspectDegrees}°`},
   ...(cliff.notes?[{key:'notes',label:t('Cliff notes'),children:cliff.notes}]:[])]:[])] as {key:string;label:string;children:ReactNode}[])
  .map(field=>{const path=MARKED[field.key];return path&&fieldVerification({verification},path[0],path[1])?{...field,children:<Space wrap>{field.children}{mark(path[0],path[1])}</Space>}:field;});
 return <section aria-label={t(item.kind==='CLIFF'?'Cliff details':'Route details')}>
  {fields.length?<Descriptions size="small" column={1} items={fields} />:null}
  {conversion?<p><BodyText type="secondary">{t('Source grade')}: {statedGradeText(conversion.source,t)}
    {conversion.status==='CONVERTED'?` · ${t('Approximate French equivalent')}: ${conversion.french?.value}`:conversion.status==='UNRESOLVED'?` · ${t('Conversion unavailable')}`:''}
  </BodyText><UnverifiedTag entry={fieldVerification({verification},'grade')} subject={t('Source grade')}/></p>:null}
  {roped?.equipmentObservations.length?<><Heading level={5}>{t('Equipment observations')} {mark('roped','equipmentObservations')}</Heading>
    <ul>{roped.equipmentObservations.map((o,i)=><li key={i}><time dateTime={o.observedAt}>{o.observedAt.slice(0,10)}</time> — {o.note}</li>)}</ul></>:null}
  {route?<>
    {route.variantStatus?<Tag>{t(route.variantStatus==='PROJECT'?'Project':route.variantStatus==='ESTABLISHED'?'Established route':'Status unknown')}</Tag>:null}
    {route.variantOfId?<p>{onSelect?<Button variant="link" onClick={()=>onSelect(route.variantOfId!)}>
      {t('Variant of')} · {byId.get(route.variantOfId)?.name??t('Main route')}</Button>:t('Route variant')}</p>:null}
    {route.startDirections?<><Heading level={5}>{t('Route start')}</Heading><p style={{whiteSpace:'pre-wrap'}}>{route.startDirections}</p></>:null}
    {route.pitchIds.length>0||(route.statedPitchCount??1)>1?<Space wrap><Heading level={5} style={{margin:0}}>{t('Pitches')}</Heading>
      {typeof item.details.pitchCount==='number'?<Tag>{item.details.pitchCount}</Tag>:null}
      {!route.pitchSequenceComplete?<Tag>{t('Pitch sequence incomplete')}</Tag>:null}</Space>:null}
    <ol>{route.pitchIds.map((id,index)=>{const pitch=byId.get(id);return <li key={id}>
      {pitch?<RopedSymbol protectionStyle={(pitch.details.roped as {protectionStyle?:unknown}|undefined)?.protectionStyle} size={32}/>:null}
      {onSelect?<Button variant="link" onClick={()=>onSelect(id)}>{pitch?.name??`${t('Pitch')} ${index+1}`}</Button>:pitch?.name??`${t('Pitch')} ${index+1}`}
      {typeof pitch?.details.gradeValue==='string'?<><Tag>{pitch.details.gradeValue}</Tag><UnverifiedTag entry={fieldVerification({verification:VerificationSchema.safeParse(pitch.details.verification).data},'grade')} subject={t('Grade')}/></>:null}
      {pitch?.details.roped?<span>{metres((pitch.details.roped as {lengthMetres?:unknown}).lengthMetres)}</span>:null}
    </li>;})}</ol>
    {route.belays.length?<><Heading level={5}>{t('Belays')}</Heading><ul>{route.belays.map(b=><li key={b.id}>
      <strong>{b.name||t('Belay')}</strong> · {t(b.kind.toLowerCase())}{b.description?` · ${b.description}`:''}
      {b.observations.map((o,i)=><p key={i}>{o.observedAt.slice(0,10)} — {o.note}</p>)}
    </li>)}</ul></>:null}
    {route.descents.length?<><Heading level={5}>{t('Descent / Downclimb')}</Heading>{route.descents.map(d=><div key={d.id}>
      <strong>{d.name||t('Descent')}</strong><ol>{d.steps.map((s,i)=><li key={i}><Tag>{t(s.kind==='WALK'?'Walk':'Rappel')}</Tag>
        {s.lengthMetres!==null?`${s.lengthMetres} m · `:''}{s.directions||t('Directions not recorded')}
        {s.kind==='RAPPEL'&&s.fromBelayId?` · ${route.belays.find(b=>b.id===s.fromBelayId)?.name??t('Belay')}`:''}
      </li>)}</ol>
    </div>)}</>:null}
  </>:null}
 </section>;
}
