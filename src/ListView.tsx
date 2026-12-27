import { Alert, BodyText, Button, ComboBox, DataTable, Empty, Image, Segmented, Skeleton, Space, Tag } from "@topomare/ui";
import {GradeChip} from './PlacePresentation.js';
import {useMemo,useState,type ReactNode} from 'react';

import {ChevronDown,ChevronRight,Dot,Images,MapPin} from 'lucide-react';
import {explorerTree,type ExplorerNode,type ExplorerListMode,type ExplorerSort,type ExplorerTreeItem} from './model.js';
import {useExplorerLanguage} from './ExplorerProvider.js';
import {PlaceSymbol} from './PlaceSymbol.js';
import {RopedSymbol} from './RopedSymbol.js';
import {UnverifiedTag,unverifiedAccessibleName} from './UnverifiedPresentation.js';
import {fieldVerification} from './climbing/unverified.js';
import {ClimbLinePending} from './ClimbLineStatus.js';
import {SourceAssessmentStatus} from './SourceAssessmentStatus.js';

export type ListViewProps={
  nodes:readonly ExplorerNode[]|undefined;mode:ExplorerListMode;sort:ExplorerSort;
  active?:boolean|undefined;loading?:boolean|undefined;error?:string|undefined;filtering?:boolean|undefined;
  selectedId?:string|null|undefined;isSelected?:(node:ExplorerNode)=>boolean;
  expandedIds?:ReadonlySet<string>|undefined;onExpandedIds?:(ids:ReadonlySet<string>)=>void;
  onMode:(mode:ExplorerListMode)=>void;onSort:(sort:ExplorerSort)=>void;onOpen:(node:ExplorerNode)=>void;
  onShowMap?:(id:string)=>void;onShowMedia?:(id:string)=>void;
  mediaLabel?:string|undefined;childHasMore?:(id:string)=>boolean;onLoadChildren?:(node:ExplorerNode)=>void;
  onLoadMore?:()=>void;onRetry?:()=>void;
  sortOptions?:readonly ExplorerSort[]|undefined;
  columns?:readonly {key:string;title:string;render:(node:ExplorerNode)=>ReactNode}[]|undefined;
  actions?:(node:ExplorerNode)=>ReactNode;notice?:ReactNode;heading?:ReactNode;footer?:ReactNode;
};
export function ListView(props:ListViewProps){
  const {t,locale}=useExplorerLanguage();
  const tree=useMemo(()=>explorerTree(props.nodes??[]),[props.nodes]);
  const [expansion,setExpansion]=useState<ReadonlyMap<string,boolean>>(()=>new Map());
  const selected=(node:ExplorerNode)=>props.isSelected?.(node)??node.id===props.selectedId;
  const badges=(node:ExplorerNode)=><>{node.badges?.map((badge,i)=><Tag key={i} {...(badge.color?{color:badge.color}:{})}>{t(badge.label)}</Tag>)}</>;
  const actions=(node:ExplorerNode)=>props.actions?.(node)??<Space wrap>
    <Button size="small" onClick={()=>props.onOpen(node)}>{t('Open')}</Button>
    {node.mapTargetId&&props.onShowMap?<Button size="small" icon={<MapPin size={15}/>} onClick={()=>props.onShowMap!(node.mapTargetId!)}>{t('Show on map')}</Button>:null}
    {node.mediaTargetId&&props.onShowMedia?<Button size="small" icon={<Images size={15}/>} onClick={()=>props.onShowMedia!(node.mediaTargetId!)}>{t(node.mediaLabel??(node.linePendingReason?'View source photo':props.mediaLabel??'View topo'))}</Button>:null}
  </Space>;
  const path=(node:ExplorerNode)=>{
    const parents=node.path.slice(0,-1),cliff=[...parents].reverse().find(part=>part.kind==='CLIFF');
    const placement=fieldVerification(node,'climb','rockId');
    return parents.length?<>{parents.map((part,index)=><span key={part.id}>{index?' › ':null}
      {part.kind==='BRANCH'?t(part.name):part.name}
      <UnverifiedTag entry={fieldVerification(part,'name')??fieldVerification(part,'printedLabel')} subject={t('Name')}/>
      {part===cliff?<UnverifiedTag entry={placement} subject={t('Physical cliff placement')}/>:null}
    </span>)}</>:t('Root');
  };
  const record=(node:ExplorerNode)=><Space wrap className="rockexplorer-record">
    {(node.kind==='CLIFF'||node.kind==='BOULDER')?<PlaceSymbol kind={node.kind} size={32}/>:null}
    {['ROUTE','PITCH'].includes(node.kind)?<RopedSymbol protectionStyle={node.protectionStyle} size={32}/>:null}
    {node.kind==='CLIMBING_FACILITY'?<PlaceSymbol kind="CLIMBING_FACILITY" facility={node.facility} size={32}/>:null}
    {node.thumbnail?<Image width={56} height={42} style={{objectFit:'cover'}} src={node.thumbnail.url} alt={node.thumbnail.alt} />:null}
    <Button variant="link" aria-current={selected(node)?'true':undefined} aria-label={unverifiedAccessibleName(node.name,fieldVerification(node,'name'),t)} onClick={()=>props.onOpen(node)}>{node.name}</Button>
    <UnverifiedTag entry={fieldVerification(node,'name')} subject={t('Name')}/>
    <ClimbLinePending reason={node.linePendingReason}/><SourceAssessmentStatus items={node.sourceAssessments}/>
    {props.mode==='tree'?<UnverifiedTag entry={fieldVerification(node,'climb','rockId')} subject={t('Physical cliff placement')}/>:null}
    {node.review==='MARKED_PENDING'?<Tag>{t('Awaiting human review')}</Tag>:null}
    <Tag>{t(node.kind==='CLIMBING_FACILITY'?'Climbing Gym':node.kind.toLowerCase().replaceAll('_',' '))}</Tag>{badges(node)}
  </Space>;
  const renderTree=(item:ExplorerTreeItem,depth=0):ReactNode=>{
    const node=item.record,hasChildren=Boolean(item.children.length||node?.hasChildren);
    const expanded=props.expandedIds?props.expandedIds.has(item.id):expansion.get(item.id)??depth<2;
    const toggle=()=>{
      if(props.expandedIds){const next=new Set(props.expandedIds);expanded?next.delete(item.id):next.add(item.id);props.onExpandedIds?.(next);}
      else setExpansion(previous=>new Map(previous).set(item.id,!expanded));
      if(!expanded&&node?.hasChildren&&!item.children.length)props.onLoadChildren?.(node);
    };
    return <div key={item.id} className="explorer-tree-row" style={{paddingLeft:depth?18:0}} data-node-id={item.id} data-selected={node&&selected(node)}>
      <div className="rockexplorer-tree-heading"><Button variant="text" size="small" disabled={!hasChildren} aria-expanded={hasChildren?expanded:undefined} aria-label={`${t(expanded?'Collapse':'Expand')} ${item.name}`} onClick={toggle} icon={hasChildren?expanded?<ChevronDown size={16}/>:<ChevronRight size={16}/>:<Dot size={16}/>} />
        {node?record(node):<span>{item.kind==='BRANCH'?t(item.name):item.name}
          <UnverifiedTag entry={fieldVerification(item,'name')??fieldVerification(item,'printedLabel')} subject={t('Name')}/><SourceAssessmentStatus items={item.sourceAssessments}/></span>}
        {props.filtering&&node?.matched?<Tag color="green">{t('Match')}</Tag>:null}
        {node?.grade?<GradeChip grade={node.grade}/>:null}{node?<UnverifiedTag entry={fieldVerification(node,'grade')} subject={t('Grade')}/>:null}
        {node?<span className="explorer-row-actions">{actions(node)}</span>:null}
      </div>
      {expanded?item.children.map(child=>renderTree(child,depth+1)):null}
      {expanded&&node?.hasChildren&&(!item.children.length||props.childHasMore?.(node.id))&&(props.onLoadChildren||props.onLoadMore)?
        <Button size="small" busy={props.loading===true} onClick={()=>props.onLoadChildren?props.onLoadChildren(node):props.onLoadMore?.()}>{t('Load children')}</Button>:null}
    </div>;
  };
  const sortLabels:Record<ExplorerSort,string>={'path':'Order by place','last-edit':'Order by last edit','grade':'Order by grade'};
  return <section className="rockexplorer-list explorer-inventory" hidden={props.active===false} aria-label={t('List places, photos, problems and candidates')}>
    <div className="explorer-inventory-heading"><div role="status">{props.heading??(props.nodes?t('{count} records loaded').replace('{count}',String(props.nodes.length)):null)}</div>
      <Space wrap><Segmented aria-label={t('List mode')} value={props.mode} options={[{value:'tree',label:t('Tree')},{value:'flat',label:t('Flat')}]} onChange={value=>props.onMode(value as ExplorerListMode)} />
        <ComboBox aria-label={t('List sort')} value={props.sort} onChange={props.onSort} options={(props.sortOptions??['path','last-edit','grade']).map(value=>({value,label:t(sortLabels[value])}))} />
      </Space></div>
    <div className="explorer-inventory-body" aria-busy={Boolean(props.loading)}>{props.notice}
      {props.error?<Alert tone="error" title={t('List unavailable')} detail={props.error} action={props.onRetry?<Button onClick={props.onRetry}>{t('Retry')}</Button>:null} />:null}
      {props.loading&&!props.nodes?<Skeleton />:null}
      {!props.loading&&props.nodes?.length===0?<Empty description={t('No matching records')} />:null}
      {props.mode==='tree'?tree.map(item=>renderTree(item)):props.nodes?.length?<>
        <div className="explorer-inventory-mobile-cards">{props.nodes?.map(node=><article className="explorer-inventory-mobile-card" key={node.id} data-node-id={node.id} data-selected={selected(node)}>
          {record(node)}<BodyText type="secondary">{path(node)}</BodyText>
          {node.grade?<GradeChip grade={node.grade}/>:null}<UnverifiedTag entry={fieldVerification(node,'grade')} subject={t('Grade')}/><BodyText type="secondary">{new Date(node.updatedAt).toLocaleString(locale)}</BodyText>{actions(node)}
        </article>)}</div>
        <DataTable<ExplorerNode> className="explorer-inventory-desktop-table" getRowKey="id" size="small" minTableWidth={700} records={props.nodes?[...props.nodes]:[]} rowClassName={node=>selected(node)?'explorer-inventory-selected':''} rowProps={node=>({'data-node-id':node.id,'aria-selected':selected(node)})} columns={[
            {title:t('Record'),render:(_,node)=>record(node)},{title:t('Place path'),render:(_,node)=>path(node)},
            {title:t('Grade'),render:(_,node)=>node.grade?<Space size={4}><GradeChip grade={node.grade}/><UnverifiedTag entry={fieldVerification(node,'grade')}/></Space>:'—'},
            ...(props.columns??[]).map(column=>({key:column.key,title:column.title,render:(_:unknown,node:ExplorerNode)=>column.render(node)})),
            {title:t('Last edit'),render:(_,node)=>new Date(node.updatedAt).toLocaleString(locale)},
            {title:t('Actions'),render:(_,node)=>actions(node)},
          ]} />
      </>:null}
      {props.onLoadMore?<Button busy={Boolean(props.loading)} onClick={props.onLoadMore}>{t('Load more results')}</Button>:null}
      {props.footer}
    </div>
  </section>;
}
