import {describe,expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ReactNode} from 'react';
import {descriptionGroups,hasDescriptionLabels} from '../src/climbing/description-paragraphs.js';
import {RecordDescription} from '../src/RecordDescription.js';
import {ExplorerProvider} from '../src/ExplorerProvider.js';
import {portuguese} from '../src/portuguese.js';

// e7 for the user (2026-11-22): the PT UI showed Rockingest's literal "History: …" / "Access: …" paragraph prefixes
// (Casa da Pirolita 8ebe3c67). Labels become translated headings on display only; the wire text never changes.
const t=(key:string)=>portuguese[key]??key;
const pt=(node:ReactNode)=>renderToStaticMarkup(<ExplorerProvider t={t} locale="pt-PT">{node}</ExplorerProvider>);
const en=(node:ReactNode)=>renderToStaticMarkup(<ExplorerProvider t={key=>key} locale="en-GB">{node}</ExplorerProvider>);

describe('labelled description paragraphs',()=>{
  it('keeps the own paragraph first and groups mixed labels in order',()=>{
    const text='Um setor sobre o mar.\n\nAccess: Pelo trilho dos pescadores.\n\nHazards: Rocha solta.\n\nHistory: Nos últimos anos, Nuno Pinheiro…';
    expect(descriptionGroups(text)).toEqual([{label:null,paragraphs:['Um setor sobre o mar.']},{label:'Access',paragraphs:['Pelo trilho dos pescadores.']},
      {label:'Hazards',paragraphs:['Rocha solta.']},{label:'History',paragraphs:['Nos últimos anos, Nuno Pinheiro…']}]);
    const html=pt(<RecordDescription text={text}/>);
    expect(html).toContain('Um setor sobre o mar.');
    for(const heading of ['Acesso','Perigos','História'])expect(html).toContain(`>${heading}</h5>`);
    expect(html).not.toContain('History:');expect(html).not.toContain('Access:');
    expect(html.indexOf('Um setor sobre o mar.')).toBeLessThan(html.indexOf('Acesso'));
    // English shows the labels as they are, as headings.
    expect(en(<RecordDescription text={text}/>)).toContain('>History</h5>');
  });
  it('puts consecutive paragraphs with the same label under one heading',()=>{
    const text='Access: Do parque, seguir para norte.\n\nAccess: Na bifurcação, à esquerda.\n\nNotes: Maré baixa.';
    expect(descriptionGroups(text).map(g=>[g.label,g.paragraphs.length])).toEqual([['Access',2],['Notes',1]]);
    expect(pt(<RecordDescription text={text}/>).match(/>Acesso<\/h5>/gu)).toHaveLength(1);
  });
  it('leaves an unknown "Xyz: " prefix (and a label without its space) as text',()=>{
    const text='Warning: chão escorregadio.\n\nAccess:sem espaço.\n\nRestrictions: Proibido escalar na nidificação.';
    expect(descriptionGroups(text).map(g=>g.label)).toEqual([null,'Restrictions']);
    const html=pt(<RecordDescription text={text}/>);
    expect(html).toContain('Warning: chão escorregadio.');expect(html).toContain('Access:sem espaço.');expect(html).toContain('>Restrições</h5>');
  });
  it('an unlabelled text keeps its exact layout, and a row puts the label inline',()=>{
    const plain='Primeira linha\nsegunda linha.\n\nOutro parágrafo.';
    expect(hasDescriptionLabels(plain)).toBe(false);
    expect(pt(<RecordDescription text={plain}/>)).toBe(pt(<p style={{whiteSpace:'pre-wrap'}}>{plain}</p>));
    expect(pt(<RecordDescription compact text={plain}/>)).toBe(plain);
    const row=pt(<RecordDescription compact text={'Fissura limpa.\n\nHazards: Bloco instável no topo.'}/>);
    expect(row).toContain('<strong>Perigos</strong>: Bloco instável no topo.');expect(row).not.toContain('<h5');
  });
});
