/** Which records an explorer snapshot contains.
 * `false` is the viewer: pending and archived stay hidden (`readable_ids`).
 * `true` is the full editor, including archived (`editor_readable_ids`).
 * `live` is the editor's active map and list: pending in, archived out (`editor_outline_ids`).
 */
export type EditorScope=boolean|'live';
export type EditorMembership='readable_ids'|'editor_readable_ids'|'editor_outline_ids';

export function editorMembership(scope:EditorScope):EditorMembership{
  return scope==='live'?'editor_outline_ids':scope?'editor_readable_ids':'readable_ids';
}
/** Editor reads preview a pending update. The viewer keeps the accepted snapshot. */
export function editorOverlay(scope:EditorScope):boolean{
  return scope!==false;
}
/** Outlines for that snapshot. `pending` counts pending members and ignores archived ones. */
export function editorOutlines(scope:EditorScope):boolean|'pending'{
  return scope==='live'?'pending':scope;
}
