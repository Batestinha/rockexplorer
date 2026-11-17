/** Every viewport exposes the same visible section buttons. */
export async function choosePlaceSection(panel,key){
 await panel.locator('.rockexplorer-place-sections').first().locator('.rockexplorer-place-section-buttons button')
  .nth(['overview','climbing','access','history','sources'].indexOf(key)).click();
}
