/** Every viewport exposes the same visible section buttons; a record shows only its own sections (2.7.0). */
export async function choosePlaceSection(panel,key){
 await panel.locator('.rockexplorer-place-sections').first().locator(`.rockexplorer-place-section-buttons button[data-section="${key}"]`).click();
}
