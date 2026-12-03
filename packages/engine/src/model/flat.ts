// The flat version of a document: what small sizes and the flat exports draw.
import type { LogoDocument } from './types.ts';

/**
 * The flat version: a new document with every shape's paint replaced by its
 * flat colour, and no gradients or glows, nor any fitted gradient a shape
 * keeps.
 */
export function flatVersion(doc: LogoDocument): LogoDocument {
  const { glows: _glows, ...rest } = doc;
  return {
    ...rest,
    gradients: [],
    shapes: doc.shapes.map(({ fitted: _fitted, ...s }) => ({ ...s, paint: { ...s.flat, color: { ...s.flat.color } } })),
  };
}
