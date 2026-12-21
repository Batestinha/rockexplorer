import { Tag, Popover } from "@topomare/ui";

import {useExplorerLanguage} from './ExplorerProvider.js';
import type {PendingSourceAssessment} from './climbing/source-assessment-presentation.js';

const labels={location:'Cliff position under review',container_maps:'Sector guide map under review'} as const;
/** Both apps render this as pending work, not as absence or a verified reading. */
export function SourceAssessmentStatus({items,expanded=false}:{items?:readonly PendingSourceAssessment[]|undefined;expanded?:boolean}){
 const {t}=useExplorerLanguage();
 return <>{items?.map(({element,reason,sectorId})=>{
   const label=t(labels[element]),key=JSON.stringify([element,sectorId,reason]);
   return expanded?<p key={key} data-source-assessment-pending={element}><strong>{label}</strong> · {reason}</p>:
     <Popover key={key} content={reason} trigger={['hover','focus','click']}>
       <Tag data-source-assessment-pending={element} tabIndex={0} aria-label={`${label}: ${reason}`}>{label}</Tag>
     </Popover>;
 })}</>;
}
