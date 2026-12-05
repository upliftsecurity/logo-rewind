/**
 * The document model: what every phase consumes and produces. See
 * docs/DOCUMENT-MODEL.md for the full description.
 *
 * Coordinates are "logo coordinates": pixels of the working image, x to the
 * right and y down, origin at the top left. The SVG form uses them as its
 * viewBox.
 */

/** An sRGB colour, each channel an integer 0–255. */
export interface Color {
  r: number;
  g: number;
  b: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * An affine transform [a, b, c, d, e, f], as in SVG's matrix(a b c d e f):
 * x' = a·x + c·y + e, y' = b·x + d·y + f.
 */
export type Matrix = [number, number, number, number, number, number];

/** An axis-aligned rectangle. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Geometry

export interface LineSegment {
  kind: 'line';
  to: Point;
}

export interface CubicSegment {
  kind: 'cubic';
  c1: Point;
  c2: Point;
  to: Point;
}

/** An elliptical arc in SVG's endpoint form (the path command A). */
export interface ArcSegment {
  kind: 'arc';
  rx: number;
  ry: number;
  /** Rotation of the ellipse's x-axis, in degrees. */
  rotation: number;
  largeArc: boolean;
  sweep: boolean;
  to: Point;
}

export type Segment = LineSegment | CubicSegment | ArcSegment;

/**
 * One subpath: a start point and the segments that follow it. A closed
 * contour returns to its start, with a straight line if its last segment
 * ends elsewhere (SVG's Z).
 */
export interface Contour {
  start: Point;
  segments: Segment[];
  closed: boolean;
}

export type FillRule = 'nonzero' | 'evenodd';

export interface PathGeometry {
  kind: 'path';
  contours: Contour[];
  fillRule: FillRule;
}

export interface CircleGeometry {
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
}

/** `rotation` turns the ellipse about its centre, in degrees (clockwise on screen). */
export interface EllipseGeometry {
  kind: 'ellipse';
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number;
}

/** `rotation` turns the rectangle about its centre, in degrees (clockwise on screen). */
export interface RectGeometry {
  kind: 'rect';
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** A rectangle with elliptical corners of radii rx, ry, as SVG's rect. */
export interface RoundedRectGeometry {
  kind: 'roundedRect';
  x: number;
  y: number;
  width: number;
  height: number;
  rx: number;
  ry: number;
  rotation: number;
}

export type Geometry =
  | PathGeometry
  | CircleGeometry
  | EllipseGeometry
  | RectGeometry
  | RoundedRectGeometry;

// ---------------------------------------------------------------------------
// Paint

/** A colour stop: offset 0–1, colour, opacity 0–1 (0 is fully transparent). */
export interface GradientStop {
  offset: number;
  color: Color;
  opacity: number;
}

export interface LinearGradient {
  kind: 'linear';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 2 or 3 stops, offsets non-decreasing. */
  stops: GradientStop[];
  /** Applied to the gradient's coordinates (SVG's gradientTransform). */
  transform?: Matrix;
}

/** A radial gradient centred on (cx, cy): offset 0 at the centre, 1 at radius r. */
export interface RadialGradient {
  kind: 'radial';
  cx: number;
  cy: number;
  r: number;
  /** 2 or 3 stops, offsets non-decreasing. */
  stops: GradientStop[];
  /** Applied to the gradient's coordinates (SVG's gradientTransform). */
  transform?: Matrix;
}

export type Gradient = LinearGradient | RadialGradient;

export interface SolidPaint {
  kind: 'solid';
  color: Color;
  opacity: number;
}

/**
 * The shape's own gradient. Its coordinates are in the shape's box units
 * (SVG's objectBoundingBox: 0,0 is the top left of the shape's bounding box
 * and 1,1 its bottom right), so it moves and scales with the shape. Use a
 * transform to keep a radial fade circular on a shape that isn't square; see
 * ownGradientFromLogoSpace().
 */
export interface OwnGradientPaint {
  kind: 'gradient';
  gradient: Gradient;
}

/** A reference to one of the document's shared gradients. */
export interface SharedGradientPaint {
  kind: 'shared';
  gradientId: string;
}

export type Paint = SolidPaint | OwnGradientPaint | SharedGradientPaint;

/**
 * A gradient placed in logo coordinates and referenced by several shapes, so
 * a glow spanning them stays continuous.
 */
export interface SharedGradient {
  id: string;
  gradient: Gradient;
}

// ---------------------------------------------------------------------------
// Shapes and regions

export interface Shape {
  id: string;
  /** Painting order: lower is further back. Unique within a document. */
  order: number;
  geometry: Geometry;
  /** How the shape is painted at full size. */
  paint: Paint;
  /** The one flat colour used at small sizes. */
  flat: SolidPaint;
  /**
   * The shape's own gradient while it is painted otherwise, in its box units
   * as an own gradient's are: what switching it to its gradient paints it
   * with. A shape painted with its own gradient has none.
   */
  fitted?: Gradient;
  /** The ID this shape has in the document's shape-label map, if it has one. */
  labelId?: number;
}

/**
 * Known region flags. Other strings are allowed for flags later phases add.
 * A 'glow' region is paint that runs across the shapes it groups, kept in
 * the image layers it names.
 */
export type RegionFlag = 'lettering' | 'glow' | (string & {});

/** A group of shapes (and their label IDs) that carries flags. */
export interface Region {
  id: string;
  flags: RegionFlag[];
  shapeIds: string[];
  labelIds: number[];
  /** Raster layers that belong to the region, such as a glow's own image layer. */
  layerIds?: string[];
}

// ---------------------------------------------------------------------------
// Glows

/**
 * A glow: one colour laid over several shapes, drawn once, directly above
 * the topmost of them, over their visible parts as one outline, so it has no
 * edge where two of them meet. Each of its gradients fills that outline, laid
 * one over another.
 */
export interface Glow {
  id: string;
  /** The shapes it lies over: at least one, each named once. */
  shapeIds: string[];
  /** Its outline: the visible parts of its shapes, as one. */
  geometry: Geometry;
  /** The shared gradients that fill it, in the order they are drawn: at least one. */
  gradientIds: string[];
}

// ---------------------------------------------------------------------------
// Accepted suggestions

/**
 * A stretch of the fitted outline: the piece of the boundary between two
 * regions of the shape-label map that passes nearest `at`, in logo
 * coordinates. `labels` are the two regions' label IDs, the lower first; 0 is
 * the background. A piece runs between two of the fit's knots (its corners,
 * the ends of its lines and arcs, and where three regions meet) and is drawn
 * as a line, an arc, an arc of an ellipse, or curves; a boundary with no knots
 * is one piece. Plain JSON, as a step's params are.
 */
export type PieceRef = {
  labels: [number, number];
  at: { x: number; y: number };
};

/** Directions a line can be made to run in, in degrees: horizontal, 45° down to the right, vertical, 45° down to the left (y down). */
export type LineAngle = 0 | 45 | 90 | 135;

/**
 * A relationship the fitted outlines, or their paint, hold exactly.
 * 'direction': the lines run at `angle`. 'parallel': the lines run in one
 * direction. 'perpendicular': the two lines meet at a right angle. 'line':
 * the pieces are one straight line. 'circle': the pieces are arcs of one
 * circle. 'ellipse': arcs of one ellipse. 'radius': the arcs and circles have
 * one radius. 'centre': the circles, ellipses and arcs have one centre.
 * 'width': the pieces, in pairs, are the two sides of bands or gaps, every
 * pair one width apart.
 * 'corner': each piece is a rounded corner, made an arc that meets the
 * outline either side without a bend, all of one radius. 'on' (OnConstraint):
 * a centre moved onto a line or curve. 'centred' (CentredConstraint): shapes
 * moved to be centred on others. 'missing-gap' (MissingGapConstraint): a gap
 * cut where one is missing. 'mirror' and 'turn': a symmetry
 * (SymmetryConstraint). 'paint' (PaintConstraint): paint mirrored, which
 * holds the paint, not the outlines.
 */
export type Constraint =
  | { kind: 'direction'; pieces: PieceRef[]; angle: LineAngle }
  | { kind: PieceConstraintKind; pieces: PieceRef[] }
  | OnConstraint
  | CentredConstraint
  | MissingGapConstraint
  | SymmetryConstraint
  | PaintConstraint;

/** The kinds of Constraint that name pieces of the outline and nothing else, other than 'direction'. */
export type PieceConstraintKind = 'parallel' | 'perpendicular' | 'line' | 'circle' | 'ellipse' | 'radius' | 'centre' | 'width' | 'corner';

/**
 * A point moved onto a line or curve: the arcs, circles and ellipses
 * `pieces` names keep one centre, and it lies on `onto`'s line, circle or
 * ellipse (one piece), or midway between the two sides of a band or gap (two
 * pieces, held one width apart with one of them a line, an arc or an
 * ellipse).
 */
export type OnConstraint = { kind: 'on'; pieces: PieceRef[]; onto: PieceRef[] };

/**
 * Shapes moved, as they are, to be centred on others: `shapes` (labels) move
 * together across `axis` ('vertical': sideways, onto a vertical line;
 * 'horizontal': up or down, onto a horizontal one) until their centre lies on
 * the centre line of `onto`'s shapes. Their centre is the middle of their
 * outlines' box, or the one centre of the arcs and circles `pieces` names.
 * `onto` may be lettering, which doesn't move.
 */
export type CentredConstraint = { kind: 'centred'; axis: 'vertical' | 'horizontal'; shapes: number[]; onto: number[]; pieces?: PieceRef[] };

/**
 * A gap cut where one is missing: where shape `front` passes in front of
 * shape `behind` with a gap on one side and none on the other, `front` is
 * carried on across `behind` at its own width, and a gap cut on its other side
 * as wide as the one `pieces` names: its two sides, `behind`'s edge first.
 */
export type MissingGapConstraint = { kind: 'missing-gap'; front: number; behind: number; pieces: [PieceRef, PieceRef] };

/** A turn about a point, in degrees clockwise on screen. */
export type TurnAngle = 90 | 180;

/**
 * Shapes a symmetry maps onto each other, by label: each orbit lists groups of
 * shapes, and the symmetry maps each group onto the next, the last onto the
 * first. A mirror's orbits have one group (shapes symmetric with themselves)
 * or two (mirror images); a half turn's, one or two; a quarter turn's, one,
 * two or four. A group of several shapes is what together is one shape's
 * image: the knot's loop-bottom-left and arm-left, hook-right's image, are one
 * group, and the boundary between them maps inside hook-right.
 */
export type SymmetryShapes = number[][][];

/**
 * A symmetry the fitted outlines hold exactly: 'mirror', across one vertical
 * or horizontal line; 'turn', a half or a quarter turn about one point. The
 * line or point is the one the shapes best fit, shared with any other
 * symmetry about nearly the same line or point.
 */
export type SymmetryConstraint =
  | { kind: 'mirror'; axis: 'vertical' | 'horizontal'; shapes: SymmetryShapes }
  | { kind: 'turn'; angle: TurnAngle; shapes: SymmetryShapes };

/** A mirror's line: vertical or horizontal. */
export type MirrorAxis = 'vertical' | 'horizontal';

/**
 * Paint mirrored: two shapes painted as mirror images, a shape painted
 * symmetric, or a glow over a symmetric group painted symmetric. `shapes`
 * names the two shapes, or the one, by label, and `axes` the one line they
 * mirror across (a shape symmetric across both lines, both); with `glow`,
 * `shapes` names the shapes the glow lies over, and `axes` its one line.
 *
 * Mirror images of the boxes of their visible outlines, as paint follows
 * them: the line midway between two shapes, a shape's or a glow's own middle
 * line, so the paint stays mirrored whatever else is accepted, and is
 * mirrored across the shapes' own line wherever they are mirror images.
 * Each gradient is the average of the paint and its image, fitted again;
 * two shapes take one flat colour, the average of theirs.
 *
 * `was` is what they were painted with before, kept on accepting so that
 * reverting restores it, in the units of each one's visible outline's box (0,0
 * its top left, 1,1 its bottom right): each shape's paint and flat colour, in
 * `shapes`' order, or the glow's gradients, in its order.
 */
export type PaintConstraint = {
  kind: 'paint';
  axes: MirrorAxis[];
  shapes: number[];
  glow?: true;
  was?: PaintWas;
};

/** A type as plain JSON object types, as a step's params need: the same shape, its interfaces as type literals. */
export type Plain<T> = T extends object ? { [K in keyof T]: Plain<T[K]> } : T;

/** What a mirrored paint's shapes or glow were painted with before it (PaintConstraint). */
export type PaintWas = Plain<{ shapes: { paint: SolidPaint | OwnGradientPaint; flat: SolidPaint }[] } | { gradients: Gradient[] }>;

/** The kinds of Constraint. */
export type ConstraintKind = Constraint['kind'];

/**
 * A suggestion the user accepted: what accepting it did (`label`, such as
 * "Made 2 lines vertical"), and the constraints it holds the outlines, or
 * their paint, to.
 */
export type AcceptedSuggestion = {
  id: string;
  label: string;
  constraints: Constraint[];
};

// ---------------------------------------------------------------------------
// Raster layers

/** Pixels with straight (not premultiplied) alpha, 4 bytes per pixel, row by row. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * What an image layer holds. 'source': the opened image. 'paint': the logo's
 * own colours with the background taken out, its alpha how see-through each
 * shape is. 'glow': one glow's colour, its alpha the glow's strength. Other
 * strings are allowed for roles later phases add.
 */
export type ImageRole = 'source' | 'paint' | 'glow' | (string & {});

/** A raster image, such as the working copy of the original. */
export interface ImageLayer {
  kind: 'image';
  id: string;
  /** What the image holds. A layer without one is the source when its id is 'source'. */
  role?: ImageRole;
  /** Where the image sits, in logo coordinates. */
  bounds: Bounds;
  image: RgbaImage;
}

/** How a shape is painted: one colour, a fade a 2- or 3-colour gradient matches, or shading none matches. */
export type PaintKind = 'solid' | 'fade' | 'complex';

/**
 * What separation found about the shape one label marks, before the shape
 * has an outline (tracing makes the Shape).
 */
export interface LabelPaint {
  labelId: number;
  /** The one flat colour used at small sizes. */
  flat: SolidPaint;
  kind: PaintKind;
  /**
   * The kept fit, in logo coordinates: the flat colour when the shape is
   * solid, otherwise the gradient that matches it best.
   */
  fit: SolidPaint | Gradient;
  /**
   * CIEDE2000 between the fit and the original inside the shape, 2 px in from
   * its edge: the mean and the 95th percentile.
   */
  fitMean: number;
  fitP95: number;
}

/**
 * Shading decides which shape is on top: the first shape darkens to the
 * background colour toward the second's hard edge, so its own outline
 * vanishes there and the split can't be trusted. `places` are the stretches
 * of its outline where that happens.
 */
export interface ShadingOrderWarning {
  kind: 'shading-order';
  labelIds: [number, number];
  places: Bounds[];
}

/** Texture or photo-like detail over `share` (0-1) of the shapes' insides, in `places`. */
export interface TextureWarning {
  kind: 'texture';
  share: number;
  places: Bounds[];
}

/** `count` sparkles: small bright points too small to be shapes, at `places`. */
export interface SparklesWarning {
  kind: 'sparkles';
  count: number;
  places: Bounds[];
}

/** What separation warns about: where its split can't be trusted, and effects v1 doesn't rebuild. */
export type SeparationWarning = ShadingOrderWarning | TextureWarning | SparklesWarning;

/**
 * A shape-label map: one ID per pixel, 0 for background, every other ID one
 * shape. It may be finer than the working image: `bounds` says where it sits.
 */
export interface LabelLayer {
  kind: 'labels';
  id: string;
  bounds: Bounds;
  width: number;
  height: number;
  data: Uint16Array;
  /** Separation's findings per label, when the map came from separation. */
  paints?: LabelPaint[];
  /** Separation's warnings about the map, in logo coordinates. */
  warnings?: SeparationWarning[];
}

/** What an outline pixel is, in an edges layer. */
export type EdgeMark = 0 | 1 | 2;

/**
 * How each shape's outline ends, one value per pixel: 0 not on an outline,
 * 1 a hard edge, 2 a fade into the background. Tracing and fitting use it so
 * they don't treat a fade as an edge.
 */
export interface EdgesLayer {
  kind: 'edges';
  id: string;
  bounds: Bounds;
  width: number;
  height: number;
  data: Uint8Array;
}

export type RasterLayer = ImageLayer | LabelLayer | EdgesLayer;

// ---------------------------------------------------------------------------
// The document

/** Identifies one version of a document on the timeline. */
export type VersionId = string;

export interface LogoDocument {
  version: VersionId;
  /** Size of the logo coordinate space (the SVG's viewBox is 0 0 width height). */
  width: number;
  height: number;
  /** The original's background colour, or null when it is transparent or not yet known. */
  background: Color | null;
  layers: RasterLayer[];
  gradients: SharedGradient[];
  shapes: Shape[];
  regions: Region[];
  /** Glows drawn over the shapes, from repainting on; a document without any may leave this out. */
  glows?: Glow[];
  /**
   * The suggestions accepted, in id order: the shapes' outlines are the fit
   * solved with all of their constraints at once. Fitting or tracing again
   * drops them. A document with none may leave this out.
   */
  accepted?: AcceptedSuggestion[];
}
