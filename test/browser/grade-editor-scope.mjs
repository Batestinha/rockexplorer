/** Browser-owned scope for the Source grade control and its immediately
 * adjacent French conversion. Do not search the whole dialog for a mark:
 * wrapper prefixes, other fields, and source notes may have unrelated tags. */
export const gradeFormItemXPath='xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," ant-form-item ")][1]';

export function gradeEditorScope(input){
  const item=input.closest('.ant-form-item');
  const label=item?.querySelector('.ant-form-item-label');
  const conversion=item?.nextElementSibling;
  const visible=el=>{
    if(!el||!el.isConnected)return false;
    const box=el.getBoundingClientRect(),style=getComputedStyle(el);
    return box.width>0&&box.height>0&&style.visibility!=='hidden'&&style.display!=='none';
  };
  const mark=el=>el?.getAttribute('data-unverified-field')==='grade'?{
    visible:visible(el),name:el.getAttribute('aria-label'),text:el.innerText
  }:null;
  return {value:input.value,fieldLabel:label?.innerText??null,
    labelMarks:label?[...label.querySelectorAll('[data-unverified-field="grade"]')].map(mark):[],
    conversion:conversion?.innerText??null,conversionVisible:visible(conversion),
    conversionMark:mark(conversion?.nextElementSibling)};
}

export function validGradeEditorScope(witness,grade,note){
  const correctMark=mark=>mark?.visible===true&&typeof mark.name==='string'&&
    mark.name.includes(note)&&typeof mark.text==='string'&&mark.text.includes('Unverified');
  return witness?.value===grade&&typeof witness.fieldLabel==='string'&&/^Grade\b/u.test(witness.fieldLabel)&&
    witness.labelMarks?.length===1&&correctMark(witness.labelMarks[0])&&
    witness.conversionVisible===true&&witness.conversion===`French: ${grade}`&&
    correctMark(witness.conversionMark)&&witness.conversionMark.name.startsWith('Source grade · Unverified');
}
