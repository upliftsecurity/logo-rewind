// Working with a version's shapes on the page once they are fitted: what the
// panel says about them and their lettering, which flagging the shapes
// selected allow, and where the lettering is boxed on the picture.
import type { Bounds, PictureContent, PictureShape } from '@logo-rewind/engine';

export type ShapesContent = Extract<PictureContent, { kind: 'shapes' }>;

/** Shapes by their numbers in the shape-label map where they have one, else by their ids: "shape 7", "shapes 2, 3 and 4". */
export function shapeNames(content: ShapesContent, ids: readonly string[]): string {
  const byId = new Map(content.shapes.map((s) => [s.id, s]));
  const named = [...new Set(ids)].map((id) => ({ id, label: byId.get(id)?.label ?? null }));
  named.sort((a, b) => (a.label ?? Infinity) - (b.label ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const names = named.map((n) => (n.label === null ? n.id : String(n.label)));
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.length === 1 ? 'shape' : 'shapes'} ${list}`;
}

/** What the panel says about the version's lettering. */
export function letteringLine(content: ShapesContent): string {
  const lines = content.lettering.filter((l) => l.length > 0);
  if (!lines.length) return 'No shapes are flagged as lettering.';
  if (lines.length === 1) return `Lettering, boxed on the picture: ${shapeNames(content, lines[0]!)}.`;
  return `Lettering in ${lines.length} lines, boxed on the picture: ${lines.map((l) => shapeNames(content, l)).join('; ')}.`;
}

/** Whether flagging the selected shapes as lettering, and unflagging them, would each change anything. */
export function flagChoices(content: ShapesContent, chosen: readonly string[]): { flag: boolean; unflag: boolean } {
  const flagged = new Set(content.lettering.flat());
  return { flag: chosen.some((id) => !flagged.has(id)), unflag: chosen.some((id) => flagged.has(id)) };
}

/** The box around each line of lettering, in logo coordinates: its shapes' boxes together. */
export function letteringBoxes(content: ShapesContent): Bounds[] {
  const byId = new Map(content.shapes.map((s) => [s.id, s]));
  return content.lettering.flatMap((line) => {
    const boxes = line.flatMap((id) => {
      const box = byId.get(id)?.box;
      return box ? [box] : [];
    });
    if (!boxes.length) return [];
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.width));
    const y1 = Math.max(...boxes.map((b) => b.y + b.height));
    return [{ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }];
  });
}

/** The frontmost shape whose outline holds a point in logo coordinates, by `holds`; null for none. */
export function shapeAtPoint(content: ShapesContent, holds: (shape: PictureShape, index: number) => boolean): PictureShape | null {
  for (let i = content.shapes.length - 1; i >= 0; i--) if (holds(content.shapes[i]!, i)) return content.shapes[i]!;
  return null;
}
