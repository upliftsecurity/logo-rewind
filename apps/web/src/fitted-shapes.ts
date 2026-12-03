// Working with a version's shapes on the page once they are fitted: what the
// panel says about them, their lettering and complex shading, which flagging
// and painting the shapes selected allow, and where the lettering and
// complex shading are marked on the picture.
import { colorToHex, type Bounds, type PictureContent, type PictureShape } from '@logo-rewind/engine';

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

/** What the panel says about complex shading: the shapes whose shading no simple fade draws. */
export function complexLine(content: ShapesContent): string {
  const ids = content.complexShading;
  if (!ids.length) return 'No shape has shading a simple fade can’t draw.';
  const one = new Set(ids).size === 1;
  return `Complex shading, marked on the picture: ${shapeNames(content, ids)}. No simple fade draws ${one ? 'its' : 'their'} shading, so ${one ? 'it has' : 'they have'} the closest one.`;
}

/** The box of each shape flagged as complex shading, in logo coordinates. */
export function complexBoxes(content: ShapesContent): Bounds[] {
  const byId = new Map(content.shapes.map((s) => [s.id, s]));
  return [...new Set(content.complexShading)].flatMap((id) => {
    const box = byId.get(id)?.box;
    return box ? [box] : [];
  });
}

/** The shapes selected, by id, in the order chosen; ids the version doesn't have are left out. */
function picked(content: ShapesContent, chosen: readonly string[]): PictureShape[] {
  const byId = new Map(content.shapes.map((s) => [s.id, s]));
  return [...new Set(chosen)].flatMap((id) => byId.get(id) ?? []);
}

export interface PaintChoices {
  /** Painting them solid in their flat colours: some aren't. */
  solid: boolean;
  /** Painting them with their gradients: some aren't, and each of those has one. */
  gradient: boolean;
  /** Those not painted with a gradient that have none to switch to, by id. */
  noGradient: string[];
  /** Setting their flat colour to `color`, `#rrggbb`: some have another. */
  color: boolean;
}

/** Which painting by hand the shapes selected allow, each only when it would change something and can. */
export function paintChoices(content: ShapesContent, chosen: readonly string[], color: string): PaintChoices {
  const shapes = picked(content, chosen);
  const switching = shapes.filter((s) => s.paint !== 'gradient');
  const noGradient = switching.filter((s) => !s.hasGradient).map((s) => s.id);
  return {
    solid: shapes.some((s) => s.paint !== 'flat'),
    gradient: switching.length > 0 && noGradient.length === 0,
    noGradient,
    color: shapes.some((s) => colorToHex(s.flat) !== color.toLowerCase()),
  };
}

/** The flat colour the panel starts from for the shapes selected, `#rrggbb`: the first one's. */
export function startingColor(content: ShapesContent, chosen: readonly string[]): string {
  const [first] = picked(content, chosen);
  return first ? colorToHex(first.flat) : '#000000';
}
