import {parkingStartBlocked} from './walk-state.js';

/** What an approach is called on its card, its map line and its panel (e7 for the user, 2026-11-20).
 * A guide often gives an approach no name; Rockingest wrote the placeholder "Approach" on most of them (472 of 545). An
 * approach without a name of its own reads "Approach" in the viewer's language, "Approach from <parking>" when the parking it
 * starts from is known. The placeholder counts as no name until the owner clears it. A name a person typed is shown as given. */
export const APPROACH_NAME_PLACEHOLDERS:ReadonlySet<string>=new Set(['Approach']);

/** The approach's own name, or undefined when it has none (empty, or the producer's placeholder). */
export function givenApproachName(name:string|null|undefined):string|undefined{
  const trimmed=name?.trim();return trimmed&&!APPROACH_NAME_PLACEHOLDERS.has(trimmed)?trimmed:undefined;
}

type Translate=(key:string,values?:Record<string,string|number>)=>string;
/** The approach's display name: its own, else "Approach" / "Approach from <parking>", translated. */
export function approachDisplayName(name:string|null|undefined,parkingName:string|null|undefined,t:Translate):string{
  const given=givenApproachName(name);if(given)return given;
  const parking=parkingName?.trim();
  return parking?t('Approach from {parking}',{parking}):t('Approach');
}

/** A record's title in a panel, a breadcrumb or a heading: an approach by the rule above (its start parking from the view's
 * access), anything else by its own name or its kind's "Unnamed …" label, translated. */
export function recordDisplayName(view:{record:{kind:string;name:string;printedLabel?:string|null|undefined;parkingId?:string|null|undefined};
  access?:readonly {id:string;name:string;spatial?:{evidenceIds:readonly string[]}|undefined}[]|undefined},t:Translate):string{
  const r=view.record;
  if(r.kind==='APPROACH'){
    const lot=r.parkingId?view.access?.find(a=>a.id===r.parkingId):undefined;
    return approachDisplayName(r.name,parkingStartBlocked(lot?.spatial?.evidenceIds??[])?undefined:lot?.name,t);
  }
  if(r.name)return r.name;
  const label=r.kind==='BOULDER'?'Unnamed boulder':r.kind==='CLIFF'?'Unnamed cliff':'Unnamed climb';
  return r.printedLabel?`${t(label)} · ${r.printedLabel}`:t(label);
}
