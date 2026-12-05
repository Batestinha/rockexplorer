import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {gradeFormItemXPath,gradeEditorScope,validGradeEditorScope} from './grade-editor-scope.mjs';

const grade='6c/6c+',note='Independent historical grade reading differs';
const tag=(subject='')=>`<span data-unverified-field="grade" aria-label="${subject}Unverified: ${note}">${subject}Unverified</span>`;
function fixture({fieldMark=true,conversionMark=true,otherMark=true}={}){
  return `<main><div class="ant-form-item"><div class="ant-form-item-row">
  <div class="ant-form-item-label"><label>Grade ${fieldMark?tag():''}</label></div>
  <div class="ant-form-item-control"><div class="ant-form-item-control-input"><div class="ant-form-item-control-input-content">
  <input aria-label="Source grade" value="${grade}"></div></div></div></div></div>
  <div>French: ${grade}</div>
  ${conversionMark?tag('Source grade · '):'<span>not marked</span>'}
  <div class="ant-form-item"><div class="ant-form-item-label">Other grade ${otherMark?tag():''}</div>
  <input aria-label="Other grade" value="7a"></div></main>`;
}
test('actual DOM separates the complete Ant form item from prefixed nested controls and unrelated marks',async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.GRADE_EDITOR_CHROMIUM?{executablePath:process.env.GRADE_EDITOR_CHROMIUM}:{})});
  try{
    const page=await browser.newPage();
    for(const controls of [{},{fieldMark:false},{conversionMark:false}]){
      await page.setContent(fixture(controls));
      const input=page.getByRole('textbox',{name:'Source grade',exact:true});
      const old=input.locator('xpath=ancestor::*[contains(@class,"ant-form-item")][1]');
      assert.equal(await old.locator('[data-unverified-field="grade"]').count(),0);
      const field=input.locator(gradeFormItemXPath);
      assert.equal(await field.getAttribute('class'),'ant-form-item');
      assert.equal(await field.locator('.ant-form-item-label [data-unverified-field="grade"]').count(),controls.fieldMark===false?0:1);
      const observed=await input.evaluate(gradeEditorScope);
      assert.equal(validGradeEditorScope(observed,grade,note),!Object.values(controls).includes(false));
      assert.equal(validGradeEditorScope(observed,'7a',note),false);
      assert.equal(validGradeEditorScope(observed,grade,'another reading'),false);
    }
  }finally{await browser.close();}
});
