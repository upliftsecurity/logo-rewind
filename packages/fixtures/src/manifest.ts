// The manifest that describes a test logo: its shapes, how each is painted,
// shared glows, lettering and the relationships its design intends. Phase 2
// matches its regions to these shapes; the measuring tools take the shapes
// whose colour is judged from here until phase 4b can decide that itself.
// Pure: no Node, no DOM, so the app can use it too.

/**
 * How a shape is painted: one colour, a simple fade, or shading v1 should
 * flag; or undetermined, when the image can't tell which (its paintNote says
 * why), and its colour is judged as a solid shape's or a simple fade's is.
 */
export type PaintKind = 'solid' | 'simple-fade' | 'complex-shading' | 'undetermined';
export const PAINT_KINDS: readonly PaintKind[] = ['solid', 'simple-fade', 'complex-shading', 'undetermined'];

/** What a fixture shows, for the test set's variety. */
export type Trait =
  | 'lettering'
  | 'circles'
  | 'mirror-symmetry'
  | 'thin-strokes'
  | '3+-colours'
  | 'fades'
  | 'glow'
  | 'complex-shading'
  | 'solid-colours-only'
  | 'transparent';
export const TRAITS: readonly Trait[] = [
  'lettering',
  'circles',
  'mirror-symmetry',
  'thin-strokes',
  '3+-colours',
  'fades',
  'glow',
  'complex-shading',
  'solid-colours-only',
  'transparent',
];

/** A pixel of source.png: x from the left, y from the top, both whole numbers. */
export type Point = [x: number, y: number];

/**
 * One object of one colour, as the designer drew it. Pieces that another
 * object cuts apart stay one shape, and so does a part the image paints in a
 * colour the designer didn't intend (see fixtures/logos/README.md).
 */
export interface FixtureShape {
  id: string;
  paint: PaintKind;
  /** Why the shape's paint kind is what it is, where that isn't plain; required when it is undetermined. */
  paintNote?: string;
  description: string;
  /**
   * Pixels inside the shape, at least 3 px from its outline, where it is most
   * opaque. Every visible piece of the shape has at least one, and so does
   * each part of it painted in another colour.
   */
  points: Point[];
}

/** Paint that runs smoothly across several shapes, kept as one layer. */
export interface FixtureGlow {
  id: string;
  /** The shapes it lies over. */
  spans: string[];
  description: string;
  /** Where the glow is strongest, inside shapes it spans. */
  points: Point[];
}

export interface Lettering {
  /** The shapes that are letters. */
  shapes: string[];
  note: string;
}

/** The sizes, in px, the small-size notes cover. */
export type SmallSizeNoteSize = 16 | 32;
export const SMALL_SIZE_NOTE_SIZES: readonly SmallSizeNoteSize[] = [16, 32];

/** The backgrounds the small-size notes were made on. */
export type SmallSizeNoteBackground = 'light' | 'dark';
/**
 * Their colours: phase 0's. The app's dark background is phase 8's tab
 * colour instead, but these notes were made on #111111 (issue #9).
 */
export const SMALL_SIZE_NOTE_BACKGROUNDS: Readonly<Record<SmallSizeNoteBackground, string>> = {
  light: '#ffffff',
  dark: '#111111',
};

/** The kinds of small-size warning (issue #9). */
export type SmallSizeWarning = 'thin' | 'gap' | 'contrast';
export const SMALL_SIZE_WARNINGS: readonly SmallSizeWarning[] = ['thin', 'gap', 'contrast'];

/** Whether the design has a problem, or tracing caused it. */
export type SmallSizeOrigin = 'design' | 'tracing';
export const SMALL_SIZE_ORIGINS: readonly SmallSizeOrigin[] = ['design', 'tracing'];

/** One problem a person sees in the fixture's VTracer version at small sizes. */
export interface SmallSizeProblem {
  sizes: SmallSizeNoteSize[];
  backgrounds: SmallSizeNoteBackground[];
  origin: SmallSizeOrigin;
  /** The warnings that describe it; empty when it should draw none. */
  warnings: SmallSizeWarning[];
  /** Where it is: shapes, whose points count, and pixels of source.png. At least one of the two. */
  shapes?: string[];
  points?: Point[];
  note: string;
}

/**
 * The problems a person sees in the fixture's VTracer version at 16 and 32 px,
 * on the light and dark backgrounds, on the magnified real-pixel view.
 */
export interface SmallSizeNotes {
  /** The repository path of the SVG the notes were made on. */
  svg: string;
  /** Earlier notes these carry over, as a repository path with a heading anchor. */
  from?: string;
  problems: SmallSizeProblem[];
}

/** A fixture that shares another fixture's notes, such as the same logo with its background removed. */
export interface SmallSizeSameAs {
  sameAs: string;
}

/** For a fixture made from another one rather than supplied as it is. */
export interface DerivedFrom {
  id: string;
  how: string;
}

export interface FixtureManifest {
  /** The fixture's directory name. */
  id: string;
  /** source.png's size in pixels. */
  width: number;
  height: number;
  /** The background colour as #rrggbb, or null when the background is transparent. */
  background: string | null;
  derivedFrom?: DerivedFrom;
  shapes: FixtureShape[];
  sharedGlows: FixtureGlow[];
  hasLettering: boolean;
  lettering?: Lettering;
  /** What the design intends, in words: symmetry, circles, equal widths. */
  relationships: string[];
  traits: Trait[];
  /** Null until someone writes them (phase 7 needs them; earlier phases don't). */
  smallSizeProblems: SmallSizeNotes | SmallSizeSameAs | null;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const HEX = /^#[0-9a-f]{6}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function checkKeys(o: Obj, allowed: readonly string[], where: string, errors: string[]): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${where}: unknown field "${k}"`);
}

function checkPoints(v: unknown, where: string, width: number, height: number, errors: string[]): void {
  if (!Array.isArray(v) || v.length === 0) {
    errors.push(`${where}: points must list at least one point`);
    return;
  }
  for (const p of v) {
    const ok =
      Array.isArray(p) &&
      p.length === 2 &&
      p.every((n) => Number.isInteger(n)) &&
      p[0] >= 0 &&
      p[1] >= 0 &&
      p[0] < width &&
      p[1] < height;
    if (!ok) errors.push(`${where}: ${JSON.stringify(p)} is not a pixel of the ${width}×${height} image`);
  }
}

/** A list of items from `allowed`, none twice, with at least one unless `empty` is set. */
function checkChoices(v: unknown, allowed: readonly unknown[], where: string, errors: string[], { empty = false } = {}): void {
  if (!Array.isArray(v) || (!empty && v.length === 0)) {
    errors.push(`${where}: must list ${empty ? '' : 'at least one of '}${allowed.join(', ')}`);
    return;
  }
  if (!v.every((x) => allowed.includes(x))) errors.push(`${where}: each must be one of ${allowed.join(', ')}`);
  else if (new Set(v).size !== v.length) errors.push(`${where}: listed twice`);
}

function checkSmallSizeProblems(v: unknown, id: unknown, shapeIds: Set<string>, width: number, height: number, errors: string[]): void {
  if (v === null) return;
  if (!isObj(v)) {
    errors.push('smallSizeProblems: must be null, {"sameAs": "<fixture id>"} or {"svg", "from"?, "problems"}');
    return;
  }
  if ('sameAs' in v) {
    checkKeys(v, ['sameAs'], 'smallSizeProblems', errors);
    if (!isStr(v.sameAs) || !ID.test(v.sameAs)) errors.push('smallSizeProblems: sameAs must be a fixture id');
    else if (v.sameAs === id) errors.push('smallSizeProblems: sameAs names the fixture itself');
    return;
  }
  checkKeys(v, ['svg', 'from', 'problems'], 'smallSizeProblems', errors);
  if (!isStr(v.svg) || !/^[^\s#]+\.svg$/.test(v.svg)) errors.push('smallSizeProblems: svg must be the repository path of an .svg file');
  if (v.from !== undefined && !(isStr(v.from) && /^[^#\s]+#[a-z0-9-]+$/.test(v.from))) {
    errors.push('smallSizeProblems: from must be "<path>#<heading>"');
  }
  if (!Array.isArray(v.problems) || v.problems.length === 0) {
    errors.push('smallSizeProblems: problems must list at least one problem');
    return;
  }
  for (const [i, p] of v.problems.entries()) {
    const where = `smallSizeProblems.problems[${i}]`;
    if (!isObj(p)) {
      errors.push(`${where}: must be an object`);
      continue;
    }
    checkKeys(p, ['sizes', 'backgrounds', 'origin', 'warnings', 'shapes', 'points', 'note'], where, errors);
    checkChoices(p.sizes, SMALL_SIZE_NOTE_SIZES, `${where}.sizes`, errors);
    checkChoices(p.backgrounds, Object.keys(SMALL_SIZE_NOTE_BACKGROUNDS), `${where}.backgrounds`, errors);
    if (!SMALL_SIZE_ORIGINS.includes(p.origin as SmallSizeOrigin)) errors.push(`${where}: origin must be one of ${SMALL_SIZE_ORIGINS.join(', ')}`);
    checkChoices(p.warnings, SMALL_SIZE_WARNINGS, `${where}.warnings`, errors, { empty: true });
    // The check judges the drawing it is given and never sees the original (issue #9).
    if (p.origin === 'tracing' && Array.isArray(p.warnings) && p.warnings.length) {
      errors.push(`${where}: a problem tracing caused has no warnings`);
    }
    if (p.shapes === undefined && p.points === undefined) errors.push(`${where}: must say where it is, with shapes, points or both`);
    if (p.shapes !== undefined) {
      if (!isStrList(p.shapes) || p.shapes.length === 0) errors.push(`${where}: shapes must name at least one shape`);
      else for (const s of p.shapes) if (!shapeIds.has(s)) errors.push(`${where}: shapes names "${s}", which is not a shape`);
    }
    if (p.points !== undefined) checkPoints(p.points, where, width, height, errors);
    if (!isStr(p.note)) errors.push(`${where}: note is missing`);
  }
}

/**
 * Everything wrong with a parsed manifest.json, as readable messages; empty
 * when it is valid. Checks the fields and their types, and that every shape
 * a glow or the lettering names exists.
 */
export function validateManifest(value: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(value)) return ['The manifest must be a JSON object'];
  const m = value;
  checkKeys(
    m,
    ['id', 'width', 'height', 'background', 'derivedFrom', 'shapes', 'sharedGlows', 'hasLettering', 'lettering', 'relationships', 'traits', 'smallSizeProblems'],
    'manifest',
    errors,
  );
  if (!isStr(m.id) || !ID.test(m.id)) errors.push('id: must be letters, digits and dashes');
  const sizeOk = Number.isInteger(m.width) && Number.isInteger(m.height) && (m.width as number) > 0 && (m.height as number) > 0;
  if (!sizeOk) errors.push('width, height: must be positive whole numbers');
  const width = sizeOk ? (m.width as number) : 0;
  const height = sizeOk ? (m.height as number) : 0;
  if (!(m.background === null || (typeof m.background === 'string' && HEX.test(m.background)))) {
    errors.push('background: must be #rrggbb in lower case, or null for a transparent background');
  }
  if (m.derivedFrom !== undefined) {
    const d = m.derivedFrom;
    if (!isObj(d) || !isStr(d.id) || !isStr(d.how)) errors.push('derivedFrom: must have an id and how');
    else checkKeys(d, ['id', 'how'], 'derivedFrom', errors);
  }

  const shapeIds = new Set<string>();
  if (!Array.isArray(m.shapes) || m.shapes.length === 0) errors.push('shapes: must list at least one shape');
  else {
    for (const [i, s] of m.shapes.entries()) {
      const where = `shapes[${i}]`;
      if (!isObj(s)) {
        errors.push(`${where}: must be an object`);
        continue;
      }
      checkKeys(s, ['id', 'paint', 'paintNote', 'description', 'points'], where, errors);
      if (!isStr(s.id) || !ID.test(s.id)) errors.push(`${where}: id must be letters, digits and dashes`);
      else if (shapeIds.has(s.id)) errors.push(`${where}: id "${s.id}" is used twice`);
      else shapeIds.add(s.id);
      if (!PAINT_KINDS.includes(s.paint as PaintKind)) errors.push(`${where}: paint must be one of ${PAINT_KINDS.join(', ')}`);
      if (s.paintNote !== undefined && !isStr(s.paintNote)) errors.push(`${where}: paintNote must be text`);
      if (s.paint === 'undetermined' && !isStr(s.paintNote)) errors.push(`${where}: an undetermined paint needs a paintNote saying why`);
      if (!isStr(s.description)) errors.push(`${where}: description is missing`);
      checkPoints(s.points, `${where} (${String(s.id)})`, width, height, errors);
    }
  }

  if (!Array.isArray(m.sharedGlows)) errors.push('sharedGlows: must be a list (empty when there are none)');
  else {
    const glowIds = new Set<string>();
    for (const [i, g] of m.sharedGlows.entries()) {
      const where = `sharedGlows[${i}]`;
      if (!isObj(g)) {
        errors.push(`${where}: must be an object`);
        continue;
      }
      checkKeys(g, ['id', 'spans', 'description', 'points'], where, errors);
      if (!isStr(g.id) || !ID.test(g.id)) errors.push(`${where}: id must be letters, digits and dashes`);
      else if (glowIds.has(g.id) || shapeIds.has(g.id)) errors.push(`${where}: id "${g.id}" is used twice`);
      else glowIds.add(g.id);
      if (!isStrList(g.spans) || g.spans.length < 2) errors.push(`${where}: spans must name at least two shapes`);
      else for (const id of g.spans) if (!shapeIds.has(id)) errors.push(`${where}: spans names "${id}", which is not a shape`);
      if (!isStr(g.description)) errors.push(`${where}: description is missing`);
      checkPoints(g.points, `${where} (${String(g.id)})`, width, height, errors);
    }
  }

  if (typeof m.hasLettering !== 'boolean') errors.push('hasLettering: must be true or false');
  if (m.lettering !== undefined) {
    const l = m.lettering;
    if (!isObj(l) || !isStrList(l.shapes) || l.shapes.length === 0 || !isStr(l.note)) {
      errors.push('lettering: must have shapes (at least one) and a note');
    } else {
      checkKeys(l, ['shapes', 'note'], 'lettering', errors);
      for (const id of l.shapes) if (!shapeIds.has(id)) errors.push(`lettering: names "${id}", which is not a shape`);
    }
  }
  if (m.hasLettering === true && m.lettering === undefined) errors.push('lettering: must say which shapes are letters');
  if (m.hasLettering === false && m.lettering !== undefined) errors.push('lettering: given, but hasLettering is false');

  if (!isStrList(m.relationships)) errors.push('relationships: must be a list of sentences');
  if (!Array.isArray(m.traits) || !m.traits.every((t) => TRAITS.includes(t as Trait))) {
    errors.push(`traits: each must be one of ${TRAITS.join(', ')}`);
  } else if (new Set(m.traits).size !== m.traits.length) errors.push('traits: listed twice');
  checkSmallSizeProblems(m.smallSizeProblems, m.id, shapeIds, width, height, errors);
  if (m.background === null && Array.isArray(m.traits) && !m.traits.includes('transparent')) {
    errors.push('traits: a fixture with a transparent background must list "transparent"');
  }
  return errors;
}

export class InvalidManifestError extends Error {
  readonly errors: string[];
  constructor(id: string, errors: string[]) {
    super(`Fixture manifest ${id} is not valid:\n- ${errors.join('\n- ')}`);
    this.name = 'InvalidManifestError';
    this.errors = errors;
  }
}

/** The manifest, checked; throws InvalidManifestError listing every problem. */
export function parseManifest(value: unknown, name = 'manifest'): FixtureManifest {
  const errors = validateManifest(value);
  if (errors.length) throw new InvalidManifestError(name, errors);
  return value as FixtureManifest;
}

/**
 * The shapes whose colour the measuring tools judge: solid ones, simple fades
 * and undetermined ones. Complex shading is expected to be flagged, not
 * matched.
 */
export function colorJudgedShapes(manifest: FixtureManifest): string[] {
  return manifest.shapes.filter((s) => s.paint !== 'complex-shading').map((s) => s.id);
}
