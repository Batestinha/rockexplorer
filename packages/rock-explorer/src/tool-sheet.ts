/** Where a phone's tool sheet can rest: its header only, half the workspace, or all of it. */
export type SheetStop = 'peek' | 'half' | 'full'
export const SHEET_PEEK = 56

export function sheetStops(available: number): Record<SheetStop, number> {
  const height = Math.max(SHEET_PEEK, available)
  return { peek: SHEET_PEEK, half: Math.max(SHEET_PEEK, Math.round(height * 0.5)), full: height }
}

/** A tap on the grip cycles upwards and wraps to the header, so one control reaches every stop. */
export function nextSheetStop(stop: SheetStop): SheetStop {
  return stop === 'peek' ? 'half' : stop === 'half' ? 'full' : 'peek'
}
