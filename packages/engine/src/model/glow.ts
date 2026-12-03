// Glows (#13): one colour laid over several shapes, drawn once over their
// visible parts.
import type { Glow, LogoDocument } from './types.ts';

/**
 * Each shape's glows, by the shape's id: a glow is drawn directly above the
 * topmost shape it lies over, glows above the same shape in the document's
 * order.
 */
export function glowsByTopShape(doc: LogoDocument): Map<string, Glow[]> {
  const order = new Map(doc.shapes.map((s) => [s.id, s.order]));
  const above = new Map<string, Glow[]>();
  for (const g of doc.glows ?? []) {
    const top = g.shapeIds.reduce((a, b) => (order.get(b)! > order.get(a)! ? b : a));
    above.set(top, [...(above.get(top) ?? []), g]);
  }
  return above;
}

/** The document without its glows: for drawing its shapes alone, as silhouettes or in other paint. */
export function withoutGlows(doc: LogoDocument): LogoDocument {
  const { glows: _glows, ...rest } = doc;
  return rest;
}
