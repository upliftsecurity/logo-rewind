// The flat version of a document: what small sizes and the flat exports draw.
import type { LogoDocument } from './types.ts';

/** The flat version: a new document with every shape's paint replaced by its flat colour, and no gradients. */
export function flatVersion(doc: LogoDocument): LogoDocument {
  return {
    ...doc,
    gradients: [],
    shapes: doc.shapes.map((s) => ({ ...s, paint: { ...s.flat, color: { ...s.flat.color } } })),
  };
}
