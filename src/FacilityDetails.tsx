import {DisciplineIcon} from './DisciplineIcon.js';
import { Descriptions, Heading, Space, Tag } from "@topomare/ui";

import {FacilityDetailsSchema,facilityAccessLabels,facilityStatusLabels,facilityBoardLabels,facilityVerification} from './climbing/facility.js';
import {useExplorerLanguage} from './ExplorerProvider.js';

/** Shared by the editor, viewer and downloaded venue details. */
export function FacilityDetails({item}:{item:{kind:string;details:Record<string,unknown>}}){
 const {t}=useExplorerLanguage(),f=FacilityDetailsSchema.safeParse(item.details.facility).data;
 if(item.kind!=='CLIMBING_FACILITY'||!f)return null;
 const verification=facilityVerification(f);
 const answer=(value:boolean|null)=>t(value===null?'Not recorded':value?'Yes':'No');
 return <section aria-label={t('Climbing gym details')}>
  <Space wrap><Tag>{t(facilityStatusLabels[f.status])}</Tag><Tag>{t(facilityAccessLabels[f.access])}</Tag></Space>
  <Descriptions size="small" column={1} items={[
   {key:'address',label:t('Address'),children:f.address||t('Not recorded')},
   {key:'website',label:t('Website'),children:f.website?<a href={f.website} target="_blank" rel="noreferrer">{f.website}</a>:t('Not recorded')},
   {key:'hours',label:t('Opening hours'),children:f.openingHours||t('Not recorded')},
   {key:'access',label:t('Access notes'),children:f.accessNotes||t('Not recorded')},
   {key:'bouldering',label:<><DisciplineIcon discipline="BOULDERING"/> {t('Bouldering')}</>,children:answer(f.boards.length?true:f.bouldering)},
   {key:'lead',label:t('Lead climbing'),children:answer(f.lead)},
   {key:'topRope',label:t('Top rope'),children:answer(f.topRope)},
   {key:'autoBelay',label:t('Auto belay'),children:answer(f.autoBelay)},
   {key:'boards',label:t('Training boards'),children:f.boards.length?<Space wrap>{f.boards.map(board=><Tag key={board}>{t(facilityBoardLabels[board])}</Tag>)}</Space>:t('Not recorded')},
   {key:'verified',label:t('Last verified'),children:f.verifiedAt?<time dateTime={f.verifiedAt}>{f.verifiedAt.slice(0,10)}</time>:t('Not recorded')},
   {key:'verificationDue',label:t('Next verification'),children:verification.due?<Tag color="gold">{t('Verification due')}</Tag>:<time dateTime={verification.dueAt!}>{verification.dueAt!.slice(0,10)}</time>},
  ]} />
  {f.references.length?<><Heading level={5}>{t('Sources')}</Heading><ul>{f.references.map((ref,i)=><li key={i}>
   <a href={ref.url} target="_blank" rel="noreferrer">{ref.note||new URL(ref.url).hostname}</a>{' · '}<time dateTime={ref.checkedAt}>{ref.checkedAt.slice(0,10)}</time>
  </li>)}</ul></>:null}
 </section>;
}
