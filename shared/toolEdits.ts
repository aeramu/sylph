// Normalize the edit tool's arguments into a list of { oldText, newText } pairs.
// Handles the array form, the legacy flat form, and edits sent as a JSON string.
export function getEdits(args?: Record<string, any>): { oldText: string; newText: string }[] {
  if (!args) return [];
  let edits = args.edits;
  if (typeof edits === 'string') {
    try { edits = JSON.parse(edits); } catch { edits = undefined; }
  }
  if (Array.isArray(edits)) {
    return edits.map((e: any) => ({ oldText: String(e?.oldText ?? ''), newText: String(e?.newText ?? '') }));
  }
  if (typeof args.oldText === 'string' || typeof args.newText === 'string') {
    return [{ oldText: String(args.oldText ?? ''), newText: String(args.newText ?? '') }];
  }
  return [];
}
