import type { Geometry, Gradient, Matrix } from './types.ts';
import { localBounds, geometryTransform } from './geometry.ts';
import { IDENTITY, invert, isIdentity, multiply } from './matrix.ts';

/**
 * The transform from a shape's box units (objectBoundingBox) to logo
 * coordinates, including the shape's own rotation.
 */
export function boxToLogo(geometry: Geometry): Matrix {
  const b = localBounds(geometry);
  if (!b || b.width === 0 || b.height === 0) {
    throw new Error('A shape with an empty or flat bounding box cannot carry its own gradient');
  }
  return multiply(geometryTransform(geometry), [b.width, 0, 0, b.height, b.x, b.y]);
}

function withTransform(gradient: Gradient, transform: Matrix): Gradient {
  const { transform: _old, ...rest } = gradient;
  return isIdentity(transform) ? rest : { ...rest, transform };
}

/**
 * Turns a gradient drawn in logo coordinates (as a fit to the image finds it,
 * say a circular fade of radius 552.6 px) into the same gradient as the
 * shape's own. The gradient's coordinates stay as they are; its transform
 * absorbs the mapping into the shape's box, so a circle stays a circle on a
 * shape of any proportions.
 */
export function ownGradientFromLogoSpace(geometry: Geometry, gradient: Gradient): Gradient {
  const g = gradient.transform ?? IDENTITY;
  return withTransform(gradient, multiply(invert(boxToLogo(geometry)), g));
}

/** A transform within floating point's reach of the identity, taken as none. */
const NEAR = 1e-12;

/** A gradient moved by m: its transform m · its own, none where that is the identity to within 1e-12. */
export function moveGradient(gradient: Gradient, m: Matrix): Gradient {
  const t = multiply(m, gradient.transform ?? IDENTITY);
  const { transform: _old, ...rest } = gradient;
  return t.every((v, i) => Math.abs(v - IDENTITY[i]!) <= NEAR) ? rest : { ...rest, transform: t };
}

/** The inverse of ownGradientFromLogoSpace(): a shape's own gradient in logo coordinates. */
export function ownGradientToLogoSpace(geometry: Geometry, gradient: Gradient): Gradient {
  const t = gradient.transform ?? IDENTITY;
  return withTransform(gradient, multiply(boxToLogo(geometry), t));
}

/**
 * A gradient placed in logo coordinates, as seen from inside a turned shape.
 * SVG places a userSpaceOnUse gradient in the coordinates of the element that
 * uses it, and a turned ellipse or rectangle's rotate() turns those. Written
 * on such an element, this gradient draws where the logo-space one does: its
 * transform first undoes the shape's rotation. A shape that isn't turned gets
 * the gradient unchanged.
 */
export function gradientInShapeSpace(geometry: Geometry, gradient: Gradient): Gradient {
  const turn = geometryTransform(geometry);
  if (isIdentity(turn)) return gradient;
  return withTransform(gradient, multiply(invert(turn), gradient.transform ?? IDENTITY));
}
