// Lettering (#6) on hand-made label maps: lines of text found, what isn't
// one, and flagging and unflagging shapes by hand as steps.
import { describe, expect, it } from 'vitest';
import {
  LetteringError,
  StepRegistry,
  documentToSvg,
  findLettering,
  flagLettering,
  flagLetteringStep,
  svgToDocument,
  unflagLettering,
  unflagLetteringStep,
  validateDocument,
  type LabelLayer,
  type LogoDocument,
  type Region,
  type Shape,
} from '../src/index.ts';

const W = 800;
const H = 600;
const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** A box on the map: left, top, width, height, in map pixels. */
type Rect = [number, number, number, number];

/** A traced document over a map of boxes, the n-th box labelled n + 1: one shape per label, its placeholder outline its box. */
function traced(rects: Rect[], extra: Partial<LogoDocument> = {}): LogoDocument {
  const data = new Uint16Array(W * H);
  rects.forEach(([x, y, w, h], k) => {
    for (let r = y; r < y + h; r++) data.fill(k + 1, r * W + x, r * W + x + w);
  });
  const layer: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: W, height: H }, width: W, height: H, data };
  const shapes: Shape[] = rects.map(([x, y, width, height], k) => ({
    id: `shape-${k + 1}`,
    order: k + 1,
    geometry: { kind: 'rect', x, y, width, height, rotation: 0 },
    paint: black,
    flat: black,
    labelId: k + 1,
  }));
  return { version: 'traced', width: W, height: H, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [], ...extra };
}

/** A word on a baseline at y 400: a capital 100 px tall, then x-height letters 70 px tall, round ones dipping 2 px below. */
const WORD: Rect[] = [
  [100, 300, 60, 100],
  [175, 330, 55, 72],
  [245, 330, 55, 70],
  [315, 330, 55, 72],
  [385, 332, 20, 68],
];
/** The dot of the word's last letter, an i. */
const DOT: Rect = [387, 305, 16, 16];
/** A mark above the word, far taller than its letters. */
const MARK: Rect = [150, 40, 220, 220];

const lettering = (regions: Region[]) => regions.filter((r) => r.flags.includes('lettering'));
const ids = (n: number[]) => n.map((k) => `shape-${k}`);

describe('finding lettering', () => {
  it('finds a word on one baseline, with its i’s dot, and not the mark above it', () => {
    const doc = traced([MARK, ...WORD, DOT]);
    expect(findLettering(doc)).toEqual([{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6, 7]), labelIds: [2, 3, 4, 5, 6, 7] }]);
  });

  it('gives each line of text a region of its own, top to bottom, in reading order', () => {
    const below = WORD.map(([x, y, w, h]): Rect => [x + 200, y + 150, w, h]);
    const doc = traced([...below, ...WORD]);
    expect(findLettering(doc).map((r) => [r.id, r.shapeIds])).toEqual([
      ['lettering-1', ids([6, 7, 8, 9, 10])],
      ['lettering-2', ids([1, 2, 3, 4, 5])],
    ]);
  });

  it.each<[string, Rect[]]>([
    ['two letters', WORD.slice(0, 2)],
    ['shapes overlapping across more than kerning does', [[100, 300, 300, 100], [300, 320, 200, 80], [420, 300, 300, 100]]],
    ['shapes further apart than a word space', [[20, 300, 40, 100], [180, 300, 40, 100], [340, 300, 40, 100]]],
    ['shapes more than twice as tall as each other', [[100, 290, 50, 110], [170, 350, 50, 50], [240, 350, 50, 50]]],
    ['shapes off one baseline', [[100, 300, 50, 100], [170, 290, 50, 100], [240, 310, 50, 100]]],
  ])('finds none in %s', (_what, rects) => {
    expect(findLettering(traced(rects))).toEqual([]);
  });

  it('finds the lettering afresh: a region flagged lettering alone goes, one flagged with other words keeps them, and others stay', () => {
    const regions: Region[] = [
      { id: 'lettering-1', flags: ['other'], shapeIds: ids([1]), labelIds: [1] },
      { id: 'old', flags: ['lettering'], shapeIds: ids([1]), labelIds: [1] },
      { id: 'both', flags: ['lettering', 'other'], shapeIds: ids([1]), labelIds: [1] },
    ];
    const doc = traced([MARK, ...WORD], { regions });
    expect(findLettering(doc)).toEqual([
      regions[0],
      { id: 'both', flags: ['other'], shapeIds: ids([1]), labelIds: [1] },
      { id: 'lettering-2', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6]), labelIds: [2, 3, 4, 5, 6] },
    ]);
  });

  it('measures shapes without a label on the map by their outlines', () => {
    const doc = traced(WORD);
    const unlabelled = { ...doc, layers: [], shapes: doc.shapes.map(({ labelId: _, ...s }) => s) };
    expect(findLettering(unlabelled)).toEqual([{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([1, 2, 3, 4, 5]), labelIds: [] }]);
  });
});

describe('flagging lettering by hand', () => {
  /** The word found as lettering, its i's dot left out of it, and the mark. */
  const found = (): LogoDocument => {
    const doc = traced([MARK, ...WORD, DOT]);
    return { ...doc, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6]), labelIds: [2, 3, 4, 5, 6] }] };
  };

  it('puts a shape on the line it sits on, in reading order, and one elsewhere in a line of its own', () => {
    const out = flagLettering(found(), ['shape-7', 'shape-1']);
    expect(out.regions).toEqual([
      { id: 'lettering-1', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6, 7]), labelIds: [2, 3, 4, 5, 6, 7] },
      { id: 'lettering-2', flags: ['lettering'], shapeIds: ids([1]), labelIds: [1] },
    ]);
    expect(validateDocument(out)).toEqual([]);
  });

  it('starts one line for shapes flagged together on it', () => {
    const doc = traced([...WORD]);
    expect(flagLettering(doc, ['shape-3', 'shape-1']).regions).toEqual([{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([1, 3]), labelIds: [1, 3] }]);
  });

  it('adds nothing to a region flagged with other words too', () => {
    const doc = found();
    const both: Region = { ...doc.regions[0]!, id: 'both', flags: ['lettering', 'other'] };
    const out = flagLettering({ ...doc, regions: [both] }, ['shape-7']);
    expect(out.regions).toEqual([both, { id: 'lettering-1', flags: ['lettering'], shapeIds: ids([7]), labelIds: [7] }]);
  });

  it.each<[string, unknown, RegExp]>([
    ['no shapes', [], /Choose one or more shapes to flag/],
    ['a shape the version doesn’t have', ['shape-99'], /no shape shape-99/],
    ['a shape already flagged', ['shape-2'], /already flagged as lettering/],
  ])('refuses %s', (_what, shapes, message) => {
    expect(() => flagLettering(found(), shapes as string[])).toThrow(LetteringError);
    expect(() => flagLettering(found(), shapes as string[])).toThrow(message);
  });
});

describe('unflagging lettering by hand', () => {
  const found = (): LogoDocument => {
    const doc = traced([MARK, ...WORD, DOT]);
    return { ...doc, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6, 7]), labelIds: [2, 3, 4, 5, 6, 7] }] };
  };

  it('takes shapes and their labels out of their line, and a line left empty goes', () => {
    expect(unflagLettering(found(), ['shape-7', 'shape-2']).regions).toEqual([{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([3, 4, 5, 6]), labelIds: [3, 4, 5, 6] }]);
    expect(unflagLettering(found(), ids([2, 3, 4, 5, 6, 7])).regions).toEqual([]);
  });

  it('keeps a region’s other words for all its shapes, and its other shapes as lettering', () => {
    const doc = found();
    const both: Region = { ...doc.regions[0]!, flags: ['lettering', 'other'] };
    expect(unflagLettering({ ...doc, regions: [both] }, ['shape-7']).regions).toEqual([
      { ...both, flags: ['other'] },
      { id: 'lettering-2', flags: ['lettering'], shapeIds: ids([2, 3, 4, 5, 6]), labelIds: [2, 3, 4, 5, 6] },
    ]);
  });

  it('refuses shapes none of which is lettering', () => {
    expect(() => unflagLettering(found(), ['shape-1'])).toThrow(/not flagged as lettering/);
  });
});

describe('the lettering steps', () => {
  const steps = new StepRegistry().register(flagLetteringStep).register(unflagLetteringStep);
  const doc = (): LogoDocument => ({ ...traced([MARK, ...WORD, DOT]), regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ids([2, 3, 4]), labelIds: [2, 3, 4] }] });

  it('label themselves with the shapes they flag, and replay', () => {
    const input = doc();
    const before = JSON.stringify(input.regions);
    const flagged = steps.apply('flag-lettering', { shapes: ['shape-5', 'shape-6'] }, input, 'flagged');
    expect(JSON.stringify(input.regions)).toBe(before);
    expect(steps.label('flag-lettering', flagged.step.params, flagged.document)).toBe('Flagged shapes 5 and 6 as lettering');
    expect(steps.replay(flagged.step, input)).toEqual(flagged.document);
    const unflagged = steps.apply('unflag-lettering', { shapes: ['shape-2'] }, flagged.document, 'unflagged');
    expect(steps.label('unflag-lettering', unflagged.step.params, unflagged.document)).toBe('Flagged shape 2 as not lettering');
    expect(steps.replay(unflagged.step, flagged.document)).toEqual(unflagged.document);
  });

  it('make versions that read back the same from SVG', () => {
    const out = steps.apply('flag-lettering', { shapes: ['shape-1'] }, doc(), 'flagged').document;
    expect(svgToDocument(documentToSvg(out)).document.regions).toEqual(out.regions);
  });
});
