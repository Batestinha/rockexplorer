/** Both the narrow-panel select and expanded navigation operate the same sections. */
export async function choosePlaceSection(panel,key){
 const sections=panel.locator('.rockexplorer-place-sections').first(),select=sections.locator('select');
 if(await select.isVisible())await select.selectOption(key);
 else await sections.locator('.rockexplorer-place-section-buttons button').nth(['overview','climbing','access','history','sources'].indexOf(key)).click();
}
