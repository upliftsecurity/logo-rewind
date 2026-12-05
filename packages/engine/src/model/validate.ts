import type {
  AcceptedSuggestion,
  Bounds,
  CentredConstraint,
  ConstraintKind,
  LineAngle,
  PaintConstraint,
  PieceRef,
  SymmetryConstraint,
  Geometry,
  Gradient,
  LabelPaint,
  SeparationWarning,
  LogoDocument,
  Matrix,
  Paint,
  Segment,
  SolidPaint,
} from './types.ts';
import { colorsEqual, isValidColor } from './color.ts';
import { localBounds } from './geometry.ts';
import { isInvertible } from './matrix.ts';

/** Shape, gradient, layer and region ids: usable as XML ids and in space-separated lists. */
export const ID_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** The XML id the SVG form gives a shape's own gradient. */
export function ownGradientElementId(shapeId: string): string {
  return `${shapeId}-paint`;
}

const finite = (...vs: number[]) => vs.every((v) => Number.isFinite(v));
const unit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

function checkMatrix(m: Matrix | undefined, where: string, errors: string[]): void {
  if (m === undefined) return;
  if (m.length !== 6 || !finite(...m)) errors.push(`${where}: transform must be 6 finite numbers`);
  else if (!isInvertible(m)) errors.push(`${where}: transform must be invertible`);
}

function checkSolid(p: SolidPaint, where: string, errors: string[]): void {
  if (p.kind !== 'solid') errors.push(`${where}: must be a solid paint`);
  if (!isValidColor(p.color)) errors.push(`${where}: colour channels must be integers 0-255`);
  if (!unit(p.opacity)) errors.push(`${where}: opacity must be 0-1`);
}

export function checkGradient(g: Gradient, where: string, errors: string[]): void {
  if (g.stops.length < 2 || g.stops.length > 3) errors.push(`${where}: needs 2 or 3 stops, has ${g.stops.length}`);
  let last = -Infinity;
  g.stops.forEach((s, i) => {
    if (!unit(s.offset)) errors.push(`${where}: stop ${i} offset must be 0-1`);
    if (s.offset < last) errors.push(`${where}: stop offsets must not decrease`);
    last = s.offset;
    if (!isValidColor(s.color)) errors.push(`${where}: stop ${i} colour channels must be integers 0-255`);
    if (!unit(s.opacity)) errors.push(`${where}: stop ${i} opacity must be 0-1`);
  });
  if (g.kind === 'linear') {
    if (!finite(g.x1, g.y1, g.x2, g.y2)) errors.push(`${where}: coordinates must be finite`);
  } else {
    if (!finite(g.cx, g.cy, g.r)) errors.push(`${where}: coordinates must be finite`);
    if (!(g.r > 0)) errors.push(`${where}: radius must be positive`);
  }
  checkMatrix(g.transform, where, errors);
}

function checkSegment(s: Segment, where: string, errors: string[]): void {
  const pts = s.kind === 'cubic' ? [s.c1, s.c2, s.to] : [s.to];
  if (!pts.every((p) => finite(p.x, p.y))) errors.push(`${where}: points must be finite`);
  if (s.kind === 'arc') {
    if (!finite(s.rx, s.ry, s.rotation)) errors.push(`${where}: arc parameters must be finite`);
    if (!(s.rx > 0 && s.ry > 0)) errors.push(`${where}: arc radii must be positive`);
  }
}

function checkGeometry(g: Geometry, where: string, errors: string[]): void {
  switch (g.kind) {
    case 'path':
      if (g.fillRule !== 'nonzero' && g.fillRule !== 'evenodd') errors.push(`${where}: unknown fill rule`);
      if (g.contours.length === 0) errors.push(`${where}: a path needs at least one contour`);
      g.contours.forEach((c, ci) => {
        if (!finite(c.start.x, c.start.y)) errors.push(`${where} contour ${ci}: start must be finite`);
        let at = c.start;
        c.segments.forEach((s, si) => {
          checkSegment(s, `${where} contour ${ci} segment ${si}`, errors);
          // SVG draws nothing for an arc that ends where it starts, and drops it.
          if (s.kind === 'arc' && s.to.x === at.x && s.to.y === at.y) {
            errors.push(`${where} contour ${ci} segment ${si}: an arc must end away from its start point`);
          }
          at = s.to;
        });
      });
      break;
    case 'circle':
      if (!finite(g.cx, g.cy, g.r) || !(g.r > 0)) errors.push(`${where}: circle needs a finite centre and positive radius`);
      break;
    case 'ellipse':
      if (!finite(g.cx, g.cy, g.rx, g.ry, g.rotation) || !(g.rx > 0 && g.ry > 0)) {
        errors.push(`${where}: ellipse needs a finite centre, rotation and positive radii`);
      }
      break;
    case 'rect':
      if (!finite(g.x, g.y, g.width, g.height, g.rotation) || !(g.width > 0 && g.height > 0)) {
        errors.push(`${where}: rectangle needs finite position and rotation, and a positive size`);
      }
      break;
    case 'roundedRect':
      if (!finite(g.x, g.y, g.width, g.height, g.rx, g.ry, g.rotation) || !(g.width > 0 && g.height > 0)) {
        errors.push(`${where}: rounded rectangle needs finite position and rotation, and a positive size`);
      } else if (!(g.rx > 0 && g.ry > 0 && g.rx <= g.width / 2 && g.ry <= g.height / 2)) {
        errors.push(`${where}: corner radii must be positive and at most half the width and height`);
      }
      break;
    default:
      errors.push(`${where}: unknown geometry kind`);
  }
}

function checkBounds(b: Bounds, where: string, errors: string[]): void {
  if (!finite(b.x, b.y, b.width, b.height) || !(b.width > 0 && b.height > 0)) {
    errors.push(`${where}: bounds need a finite position and positive size`);
  }
}

const isLabelId = (v: number) => Number.isInteger(v) && v >= 1 && v <= 65535;

const PAINT_KINDS = new Set(['solid', 'fade', 'complex']);

function checkLabelPaints(paints: LabelPaint[], layer: string, errors: string[]): void {
  const seen = new Set<number>();
  for (const p of paints) {
    const where = `${layer} paint of label ${p.labelId}`;
    if (!isLabelId(p.labelId)) errors.push(`${where}: label must be an integer 1-65535`);
    if (seen.has(p.labelId)) errors.push(`${where}: label has two paints`);
    seen.add(p.labelId);
    checkSolid(p.flat, `${where} flat colour`, errors);
    if (!PAINT_KINDS.has(p.kind)) errors.push(`${where}: kind must be solid, fade or complex`);
    if (p.fit.kind === 'solid') checkSolid(p.fit, `${where} fit`, errors);
    else if (p.fit.kind === 'linear' || p.fit.kind === 'radial') checkGradient(p.fit, `${where} fit`, errors);
    else errors.push(`${where}: fit must be a solid paint or a gradient`);
    if (p.kind === 'solid' && !(p.fit.kind === 'solid' && colorsEqual(p.fit.color, p.flat.color) && p.fit.opacity === p.flat.opacity)) {
      errors.push(`${where}: a solid shape's fit must be its flat colour`);
    }
    if (!(Number.isFinite(p.fitMean) && p.fitMean >= 0 && Number.isFinite(p.fitP95) && p.fitP95 >= 0)) {
      errors.push(`${where}: fit differences must be finite and not negative`);
    }
  }
}

function checkWarnings(warnings: SeparationWarning[], layer: string, errors: string[]): void {
  warnings.forEach((w, k) => {
    const where = `${layer} warning ${k + 1}`;
    if (!Array.isArray(w.places)) errors.push(`${where}: places must be a list`);
    else w.places.forEach((b, j) => checkBounds(b, `${where} place ${j + 1}`, errors));
    switch (w.kind) {
      case 'shading-order':
        if (!(w.labelIds.length === 2 && w.labelIds.every(isLabelId) && w.labelIds[0] !== w.labelIds[1])) {
          errors.push(`${where}: shading order needs two different labels 1-65535`);
        }
        break;
      case 'texture':
        if (!unit(w.share)) errors.push(`${where}: texture share must be 0-1`);
        break;
      case 'sparkles':
        if (!(Number.isInteger(w.count) && w.count >= 1)) errors.push(`${where}: sparkle count must be a positive integer`);
        break;
      default:
        errors.push(`${where}: unknown warning kind`);
    }
  });
}

/** Every way the document breaks the model's rules; empty when it is valid. */
export function validateDocument(doc: LogoDocument): string[] {
  const errors: string[] = [];
  if (typeof doc.version !== 'string' || doc.version === '') errors.push('document: version must be a non-empty string');
  if (!finite(doc.width, doc.height) || !(doc.width > 0 && doc.height > 0)) {
    errors.push('document: width and height must be positive');
  }
  if (doc.background !== null && !isValidColor(doc.background)) errors.push('document: invalid background colour');

  // One XML id space: shapes, their own gradients, shared gradients and glows.
  const xmlIds = new Set<string>();
  const claim = (id: string, where: string) => {
    if (!ID_PATTERN.test(id)) errors.push(`${where}: id "${id}" must match ${ID_PATTERN}`);
    if (xmlIds.has(id)) errors.push(`${where}: id "${id}" is used twice`);
    xmlIds.add(id);
  };

  const shared = new Set<string>();
  for (const sg of doc.gradients) {
    claim(sg.id, `gradient ${sg.id}`);
    shared.add(sg.id);
    checkGradient(sg.gradient, `gradient ${sg.id}`, errors);
  }

  const orders = new Set<number>();
  const shapeIds = new Set<string>();
  for (const s of doc.shapes) {
    const where = `shape ${s.id}`;
    claim(s.id, where);
    shapeIds.add(s.id);
    if (!Number.isFinite(s.order)) errors.push(`${where}: order must be finite`);
    if (orders.has(s.order)) errors.push(`${where}: order ${s.order} is used twice`);
    orders.add(s.order);
    checkGeometry(s.geometry, where, errors);
    checkPaint(s.paint, s.geometry, where, shared, errors, claim, s.id);
    if (s.fitted !== undefined) {
      // Kept in the SVG form where an own gradient would be, so it claims that id.
      if (s.paint.kind === 'gradient') errors.push(`${where}: a shape painted with its own gradient keeps no fitted one`);
      else {
        claim(ownGradientElementId(s.id), `${where} fitted gradient`);
        checkGradient(s.fitted, `${where} fitted gradient`, errors);
        const b = localBounds(s.geometry);
        if (!b || b.width === 0 || b.height === 0) errors.push(`${where}: a shape with a flat bounding box cannot keep a fitted gradient`);
      }
    }
    checkSolid(s.flat, `${where} flat colour`, errors);
    if (s.labelId !== undefined && !isLabelId(s.labelId)) errors.push(`${where}: labelId must be an integer 1-65535`);
  }

  for (const g of doc.glows ?? []) {
    const where = `glow ${g.id}`;
    claim(g.id, where);
    if (!g.shapeIds.length) errors.push(`${where}: it must lie over at least one shape`);
    if (new Set(g.shapeIds).size !== g.shapeIds.length) errors.push(`${where}: a shape is named twice`);
    for (const id of g.shapeIds) if (!shapeIds.has(id)) errors.push(`${where}: no shape "${id}"`);
    checkGeometry(g.geometry, where, errors);
    if (g.geometry.kind !== 'path' && g.geometry.kind !== 'circle' && g.geometry.rotation !== 0) {
      errors.push(`${where}: its outline must not be turned, as its gradients are placed in logo coordinates`);
    }
    if (!g.gradientIds.length) errors.push(`${where}: it needs at least one gradient`);
    for (const id of g.gradientIds) if (!shared.has(id)) errors.push(`${where}: no shared gradient "${id}"`);
  }

  const regionIds = new Set<string>();
  for (const r of doc.regions) {
    const where = `region ${r.id}`;
    if (!ID_PATTERN.test(r.id)) errors.push(`${where}: id must match ${ID_PATTERN}`);
    if (regionIds.has(r.id)) errors.push(`${where}: id is used twice`);
    regionIds.add(r.id);
    for (const f of r.flags) if (!/^\S+$/.test(f)) errors.push(`${where}: flag "${f}" must be one word`);
    for (const id of r.shapeIds) if (!shapeIds.has(id)) errors.push(`${where}: no shape "${id}"`);
    for (const l of r.labelIds) if (!isLabelId(l)) errors.push(`${where}: label ${l} must be an integer 1-65535`);
    for (const id of r.layerIds ?? []) if (!doc.layers.some((l) => l.id === id)) errors.push(`${where}: no layer "${id}"`);
  }

  if (doc.accepted !== undefined) checkAccepted(doc.accepted, errors);

  const layerIds = new Set<string>();
  for (const l of doc.layers) {
    const where = `layer ${l.id}`;
    if (!ID_PATTERN.test(l.id)) errors.push(`${where}: id must match ${ID_PATTERN}`);
    if (layerIds.has(l.id)) errors.push(`${where}: id is used twice`);
    layerIds.add(l.id);
    checkBounds(l.bounds, where, errors);
    if (l.kind === 'image') {
      const { width, height, data } = l.image;
      if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
        errors.push(`${where}: image size must be positive integers`);
      } else if (data.length !== width * height * 4) errors.push(`${where}: image data has the wrong length`);
      if (l.role !== undefined && !/^\S+$/.test(l.role)) errors.push(`${where}: role "${l.role}" must be one word`);
    } else if (l.kind === 'edges') {
      if (!(Number.isInteger(l.width) && Number.isInteger(l.height) && l.width > 0 && l.height > 0)) {
        errors.push(`${where}: edges map size must be positive integers`);
      } else if (l.data.length !== l.width * l.height) errors.push(`${where}: edges data has the wrong length`);
      else if (l.data.some((v) => v > 2)) errors.push(`${where}: edges values must be 0, 1 or 2`);
    } else if (l.kind === 'labels') {
      if (!(Number.isInteger(l.width) && Number.isInteger(l.height) && l.width > 0 && l.height > 0)) {
        errors.push(`${where}: label map size must be positive integers`);
      } else if (l.data.length !== l.width * l.height) errors.push(`${where}: label data has the wrong length`);
      if (l.paints) checkLabelPaints(l.paints, where, errors);
      if (l.warnings) checkWarnings(l.warnings, where, errors);
    } else {
      errors.push(`${where}: unknown layer kind`);
    }
  }
  return errors;
}

const CONSTRAINT_KINDS: readonly ConstraintKind[] = ['direction', 'parallel', 'perpendicular', 'line', 'circle', 'ellipse', 'radius', 'centre', 'width', 'corner', 'on', 'centred', 'missing-gap', 'mirror', 'turn', 'paint'];
const LINE_ANGLES: readonly LineAngle[] = [0, 45, 90, 135];

/** The accepted suggestions: ids that are ids, once each, in order; each with a label and constraints that name pieces. */
function checkAccepted(accepted: AcceptedSuggestion[], errors: string[]): void {
  if (!Array.isArray(accepted)) {
    errors.push('accepted suggestions: must be a list');
    return;
  }
  accepted.forEach((a, i) => {
    const where = `accepted suggestion ${a.id}`;
    if (typeof a.id !== 'string' || !ID_PATTERN.test(a.id)) errors.push(`${where}: id must match ${ID_PATTERN}`);
    else if (i > 0 && !(accepted[i - 1]!.id < a.id)) errors.push(`${where}: suggestions must be in id order, each once`);
    if (typeof a.label !== 'string' || !a.label.trim()) errors.push(`${where}: label must be a non-empty string`);
    if (!Array.isArray(a.constraints) || !a.constraints.length) {
      errors.push(`${where}: it needs at least one constraint`);
      return;
    }
    a.constraints.forEach((c, j) => {
      const at = `${where} constraint ${j + 1}`;
      if (!CONSTRAINT_KINDS.includes(c.kind)) errors.push(`${at}: unknown kind "${String(c.kind)}"`);
      if (c.kind === 'mirror' || c.kind === 'turn') {
        checkSymmetry(c, at, errors);
        return;
      }
      if (c.kind === 'paint') {
        checkPaintConstraint(c, at, errors);
        return;
      }
      if (c.kind === 'direction' && !LINE_ANGLES.includes(c.angle)) errors.push(`${at}: angle must be one of ${LINE_ANGLES.join(', ')}`);
      if (c.kind !== 'direction' && 'angle' in c) errors.push(`${at}: only a direction has an angle`);
      if (c.kind === 'centred') {
        checkCentred(c, at, errors);
        return;
      }
      if (!Array.isArray(c.pieces) || !c.pieces.length) {
        errors.push(`${at}: it needs at least one piece`);
        return;
      }
      if (c.kind === 'perpendicular' && c.pieces.length !== 2) errors.push(`${at}: a right angle is between two pieces`);
      if (c.kind === 'width' && c.pieces.length % 2) errors.push(`${at}: a width names pieces in pairs, each a band's or a gap's two sides`);
      checkPieces(c.pieces, at, errors);
      if (c.kind === 'on') {
        if (!Array.isArray(c.onto) || (c.onto.length !== 1 && c.onto.length !== 2)) errors.push(`${at}: a centre moves onto one piece, or the middle of two`);
        else checkPieces(c.onto, at, errors);
      } else if ('onto' in c) errors.push(`${at}: only a centre moved onto a line or curve, or a centring, has \`onto\``);
      if (c.kind === 'missing-gap') {
        const ok = (l: unknown) => Number.isInteger(l) && (l as number) >= 1 && (l as number) <= 65535;
        if (!ok(c.front) || !ok(c.behind) || c.front === c.behind) errors.push(`${at}: a missing gap lies between two shapes, each named by its label, 1 to 65535`);
        const side = (i: number, l: number) => c.pieces[i]?.labels?.[0] === 0 && c.pieces[i]?.labels?.[1] === l;
        if (c.pieces.length !== 2 || !side(0, c.behind) || !side(1, c.front)) errors.push(`${at}: a missing gap names the gap there is: its edge on the shape behind, then on the shape in front`);
      }
    });
  });
}

/**
 * A mirrored paint: across a vertical line, a horizontal line or both, two
 * shapes or a glow across one; its shapes by label, each once, at most two but
 * a glow's; and what they were painted with before, where it is kept: each
 * shape's paint (solid or its own gradient) and flat colour, or each of the
 * glow's gradients.
 */
function checkPaintConstraint(c: PaintConstraint, at: string, errors: string[]): void {
  const axes: unknown[] = Array.isArray(c.axes) ? c.axes : [];
  if (!axes.length || axes.length > 2 || axes.some((a) => a !== 'vertical' && a !== 'horizontal') || new Set(axes).size !== axes.length) errors.push(`${at}: paint is mirrored across a vertical line, a horizontal line, or both`);
  const shapes: unknown[] = Array.isArray(c.shapes) ? c.shapes : [];
  if (!shapes.length || shapes.some((l) => !isLabelId(l as number)) || new Set(shapes).size !== shapes.length) errors.push(`${at}: a mirrored paint names its shapes by label, 1 to 65535, each once`);
  if (c.glow !== undefined && c.glow !== true) errors.push(`${at}: glow is true or left out`);
  if (!c.glow && shapes.length > 2) errors.push(`${at}: paint is mirrored between two shapes or within one`);
  if ((c.glow || shapes.length === 2) && axes.length !== 1) errors.push(`${at}: two shapes, or a glow, are mirrored across one line`);
  if (c.was === undefined) return;
  if (c.glow) {
    const gradients = 'gradients' in c.was ? c.was.gradients : null;
    if (!Array.isArray(gradients) || !gradients.length) errors.push(`${at}: a glow's paint before is its gradients`);
    else gradients.forEach((g, i) => checkGradient(g, `${at} gradient ${i + 1} before`, errors));
    return;
  }
  const before = 'shapes' in c.was ? c.was.shapes : null;
  if (!Array.isArray(before) || before.length !== shapes.length) {
    errors.push(`${at}: its paint before is each shape's`);
    return;
  }
  before.forEach((p, i) => {
    const where = `${at} shape ${i + 1} before`;
    checkSolid(p.flat, `${where} flat colour`, errors);
    if (p.paint.kind === 'gradient') checkGradient(p.paint.gradient, where, errors);
    else if (p.paint.kind === 'solid') checkSolid(p.paint, where, errors);
    else errors.push(`${where}: a shape was painted solid or with its own gradient`);
  });
}

/** Pieces named by the two regions either side, the lower label first, and a finite point. */
function checkPieces(pieces: PieceRef[], at: string, errors: string[]): void {
  for (const r of pieces) {
    const [a0, a1] = Array.isArray(r.labels) ? r.labels : [];
    if (r.labels?.length !== 2 || !Number.isInteger(a0) || !Number.isInteger(a1) || a0! < 0 || a1! > 65535 || !(a0! < a1!)) {
      errors.push(`${at}: a piece names two regions by label, the lower first`);
    }
    if (!r.at || !finite(r.at.x, r.at.y)) errors.push(`${at}: a piece's point must be finite`);
  }
}

/** A centring: its axis, the shapes it moves and those it centres them on, each named once by label, and the arcs it may name. */
function checkCentred(c: CentredConstraint, at: string, errors: string[]): void {
  if (c.axis !== 'vertical' && c.axis !== 'horizontal') errors.push(`${at}: a centring's line is vertical or horizontal`);
  const seen = new Set<number>();
  for (const [what, list] of [['shapes', c.shapes], ['onto', c.onto]] as const) {
    if (!Array.isArray(list) || !list.length) {
      errors.push(`${at}: it needs at least one shape in \`${what}\``);
      continue;
    }
    for (const l of list) {
      if (!Number.isInteger(l) || l < 1 || l > 65535) errors.push(`${at}: a shape is named by its label, 1 to 65535`);
      else if (seen.has(l)) errors.push(`${at}: shape ${l} is named more than once`);
      seen.add(l);
    }
  }
  if (c.pieces !== undefined) {
    if (!Array.isArray(c.pieces) || !c.pieces.length) errors.push(`${at}: a centring names arcs, if any, as pieces`);
    else checkPieces(c.pieces, at, errors);
  }
}

/** A symmetry: its axis or angle, and orbits of label groups as long as it allows, each shape in one group once. */
function checkSymmetry(c: SymmetryConstraint, at: string, errors: string[]): void {
  if (c.kind === 'mirror' && c.axis !== 'vertical' && c.axis !== 'horizontal') errors.push(`${at}: a mirror's axis is vertical or horizontal`);
  if (c.kind === 'turn' && c.angle !== 90 && c.angle !== 180) errors.push(`${at}: a turn is 90 or 180 degrees`);
  if ('pieces' in c) errors.push(`${at}: a symmetry names shapes, not pieces`);
  if (!Array.isArray(c.shapes) || !c.shapes.length) {
    errors.push(`${at}: it needs at least one shape`);
    return;
  }
  const lengths = c.kind === 'turn' && c.angle === 90 ? [1, 2, 4] : [1, 2];
  const seen = new Set<number>();
  for (const orbit of c.shapes) {
    if (!Array.isArray(orbit) || !lengths.includes(orbit.length)) {
      errors.push(`${at}: each set of shapes it maps onto each other has ${lengths.join(' or ')} groups`);
      continue;
    }
    for (const group of orbit) {
      if (!Array.isArray(group) || !group.length) {
        errors.push(`${at}: each group names at least one shape`);
        continue;
      }
      for (const l of group) {
        if (!Number.isInteger(l) || l < 1 || l > 65535) errors.push(`${at}: a shape is named by its label, 1 to 65535`);
        else if (seen.has(l)) errors.push(`${at}: shape ${l} is named more than once`);
        seen.add(l);
      }
    }
  }
}

function checkPaint(
  p: Paint,
  geometry: Geometry,
  where: string,
  shared: Set<string>,
  errors: string[],
  claim: (id: string, where: string) => void,
  shapeId: string,
): void {
  switch (p.kind) {
    case 'solid':
      checkSolid(p, `${where} paint`, errors);
      break;
    case 'gradient': {
      claim(ownGradientElementId(shapeId), `${where} own gradient`);
      checkGradient(p.gradient, `${where} own gradient`, errors);
      const b = localBounds(geometry);
      if (!b || b.width === 0 || b.height === 0) {
        errors.push(`${where}: a shape with a flat bounding box cannot carry its own gradient`);
      }
      break;
    }
    case 'shared':
      if (!shared.has(p.gradientId)) errors.push(`${where}: no shared gradient "${p.gradientId}"`);
      break;
    default:
      errors.push(`${where}: unknown paint kind`);
  }
}

export class InvalidDocumentError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    super(`Invalid document:\n- ${errors.join('\n- ')}`);
    this.name = 'InvalidDocumentError';
    this.errors = errors;
  }
}

export function assertValidDocument(doc: LogoDocument): void {
  const errors = validateDocument(doc);
  if (errors.length) throw new InvalidDocumentError(errors);
}
