// Glows (#13): one colour laid over several shapes, drawn once over their
// visible parts. The model's rules, the SVG form and the clean export, the
// flat version, a group of shapes' outline as one, and the paint fit with a
// glow drawn over a shape.
import { describe, expect, it } from 'vitest';
import {
  documentToSvg,
  exportSvg,
  fitPaint,
  flatVersion,
  glowsByTopShape,
  groupOutlines,
  svgToDocument,
  validateDocument,
  withoutGlows,
  type LabelLayer,
  type LogoDocument,
} from '../src/index.ts';
import { cleanSvg } from '../src/export/svg.ts';
import { HINGES, bestHinge, fitLine, quantiles, type Targets } from '../src/separate/paint.ts';
import { sampleDocument } from './sample-document.ts';

function errorsAfter(change: (doc: LogoDocument) => void): string[] {
  const doc = sampleDocument();
  change(doc);
  return validateDocument(doc);
}

describe('glows in the model', () => {
  it('names existing shapes, each once, and existing shared gradients, at least one of each', () => {
    expect(errorsAfter((d) => (d.glows![0]!.shapeIds = ['leaf', 'stem']))).toEqual(['glow halo: no shape "stem"']);
    expect(errorsAfter((d) => (d.glows![0]!.shapeIds = ['leaf', 'leaf']))).toEqual(['glow halo: a shape is named twice']);
    expect(errorsAfter((d) => (d.glows![0]!.shapeIds = []))).toEqual(['glow halo: it must lie over at least one shape']);
    expect(errorsAfter((d) => (d.glows![0]!.gradientIds = []))).toEqual(['glow halo: it needs at least one gradient']);
    expect(errorsAfter((d) => (d.glows![0]!.gradientIds = ['halo-paint', 'leaf-paint']))).toEqual(['glow halo: no shared gradient "leaf-paint"']);
  });

  it('shares the XML id space with shapes and gradients', () => {
    expect(errorsAfter((d) => (d.glows![0]!.id = 'petal'))).toEqual(['glow petal: id "petal" is used twice']);
    expect(errorsAfter((d) => (d.glows![0]!.id = '1halo'))).toEqual([expect.stringContaining('glow 1halo: id "1halo" must match')]);
  });

  it('has a valid outline that is not turned', () => {
    expect(errorsAfter((d) => (d.glows![0]!.geometry = { kind: 'circle', cx: 0, cy: 0, r: -1 }))).toEqual([expect.stringContaining('glow halo: circle needs')]);
    expect(errorsAfter((d) => (d.glows![0]!.geometry = { kind: 'ellipse', cx: 200, cy: 150, rx: 50, ry: 20, rotation: 0 }))).toEqual([]);
    expect(errorsAfter((d) => (d.glows![0]!.geometry = { kind: 'ellipse', cx: 200, cy: 150, rx: 50, ry: 20, rotation: 10 }))).toEqual([
      'glow halo: its outline must not be turned, as its gradients are placed in logo coordinates',
    ]);
  });

  it('is drawn directly above the topmost shape it lies over, glows above one shape in the document\'s order', () => {
    const doc = sampleDocument();
    doc.glows!.push({ ...doc.glows![0]!, id: 'halo-2', shapeIds: ['dot', 'leaf'] }, { ...doc.glows![0]!, id: 'halo-3', shapeIds: ['petal'] });
    expect([...glowsByTopShape(doc)].map(([shape, glows]) => [shape, glows.map((g) => g.id)])).toEqual([
      ['petal', ['halo', 'halo-3']],
      ['leaf', ['halo-2']],
    ]);
  });

  it('leaves the flat version, and silhouettes drawn without it', () => {
    const doc = sampleDocument();
    expect(flatVersion(doc).glows).toBeUndefined();
    expect(flatVersion(doc).gradients).toEqual([]);
    const { glows: _glows, ...rest } = doc;
    expect(withoutGlows(doc)).toStrictEqual(rest);
    expect(validateDocument(flatVersion(doc))).toEqual([]);
  });
});

describe('glows in the SVG form', () => {
  it('read back exactly, and a document with none reads back with none', () => {
    const doc = sampleDocument();
    expect(svgToDocument(documentToSvg(doc)).document.glows).toStrictEqual(doc.glows);
    const none = withoutGlows(doc);
    expect('glows' in svgToDocument(documentToSvg(none)).document).toBe(false);
  });

  it('leave out, with a warning, a glow that was moved or one with a part not filled with a shared gradient', () => {
    const svg = documentToSvg(sampleDocument());
    const moved = svgToDocument(svg.replace('<g id="halo"', '<g transform="translate(5 0)" id="halo"'));
    expect(moved.document.glows).toBeUndefined();
    expect(moved.warnings).toEqual(['The glow "halo" is turned or moved, which a glow can\'t be, and was left out']);
    const solid = svgToDocument(svg.replace('fill="url(#halo-paint-2)"', 'fill="#ff0000"'));
    expect(solid.document.glows![0]!.gradientIds).toEqual(['halo-paint']);
    expect(solid.warnings).toEqual(['The glow "halo" has a part not filled with a shared gradient, which was left out']);
  });

  it('keep only the shapes the file has, each once', () => {
    const svg = documentToSvg(sampleDocument());
    const twice = svgToDocument(svg.replace('lr:glow="leaf petal"', 'lr:glow="leaf petal leaf"'));
    expect(twice.document.glows![0]!.shapeIds).toEqual(['leaf', 'petal']);
    expect(twice.warnings).toEqual([]);
    expect(validateDocument(twice.document)).toEqual([]);
    const one = svgToDocument(svg.replace('lr:glow="leaf petal"', 'lr:glow="leaf stem"'));
    expect(one.document.glows![0]!.shapeIds).toEqual(['leaf']);
    expect(one.warnings).toEqual(['The glow "halo" names shapes the file doesn\'t have, which were left out']);
    expect(validateDocument(one.document)).toEqual([]);
    const none = svgToDocument(svg.replace('lr:glow="leaf petal"', 'lr:glow="stem"'));
    expect(none.document.glows).toBeUndefined();
    expect(none.warnings).toEqual(['The glow "halo" names shapes the file doesn\'t have, and was left out']);
  });
});

describe('glows in the clean SVGs', () => {
  it('the gradient version draws each glow as a group directly above the topmost shape it lies over, its gradients written; the flat one leaves glows out', () => {
    const doc = sampleDocument();
    const { root } = cleanSvg(doc, 'gradient');
    const drawn = root.children.flatMap((c) => (c.type === 'element' && c.name !== 'defs' ? [c.attributes.get('id')] : []));
    expect(drawn).toEqual(['bar', 'dot', 'leaf', 'petal', 'halo', 'tile', 'badge', 'unrotated-oval']);
    const svg = exportSvg(doc);
    expect(svg).toContain('<g id="halo">');
    expect(svg).toContain('fill="url(#halo-paint)"');
    expect(svg).toContain('fill="url(#halo-paint-2)"');
    expect(svg).toMatch(/<radialGradient id="halo-paint" gradientUnits="userSpaceOnUse"/);
    const flat = exportSvg(doc, { version: 'flat' });
    expect(flat).not.toContain('halo');
    expect(flat).not.toContain('Gradient');
  });
});

/** A label layer, one pixel a unit, from rows of digits. */
function labelsOf(rows: string[]): LabelLayer {
  const w = rows[0]!.length;
  const h = rows.length;
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: w, height: h }, width: w, height: h, data: Uint16Array.from(rows.join('').split('').map(Number)) };
}

/** The area a path's contours enclose (lines only), nonzero. */
function area(g: ReturnType<typeof groupOutlines>[number] | undefined): number {
  if (!g || g.kind !== 'path') return NaN;
  let a = 0;
  for (const c of g.contours) {
    const pts = [c.start, ...c.segments.map((s) => s.to)];
    for (let i = 0; i < pts.length; i++) a += pts[i]!.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * pts[i]!.y;
  }
  return Math.abs(a / 2);
}

describe("a group of shapes' outline as one", () => {
  const block = [
    '000000000000000000000000000000',
    '011111111111112222222222222220',
    ...Array.from({ length: 26 }, () => '011111111111112222222222222220'),
    '011111111111112222222222222220',
    '000000000000000000000000000000',
  ];

  it('runs round two shapes that share a boundary, with no edge between them', () => {
    const [both, one] = groupOutlines(labelsOf(block), undefined, [[1, 2], [1]]);
    expect(both!.kind === 'path' && both!.contours.length).toBe(1);
    expect(area(both)).toBeCloseTo(28 * 28, 6);
    expect(area(one)).toBeCloseTo(13 * 28, 6);
  });

  it('keeps a hole, and pieces that touch only at a corner apart', () => {
    const ring = ['0000000000000000000000', ...Array.from({ length: 20 }, (_, y) => `0${Array.from({ length: 20 }, (_, x) => (x >= 7 && x < 13 && y >= 7 && y < 13 ? 2 : 1)).join('')}0`), '0000000000000000000000'];
    const [outer, all] = groupOutlines(labelsOf(ring), undefined, [[1], [1, 2]]);
    expect(outer!.kind === 'path' && outer!.contours.length).toBe(2);
    expect(area(all)).toBeCloseTo(20 * 20, 6);
    const corners = ['000000000000000000000000000000000000000000', ...Array.from({ length: 20 }, () => `0${'1'.repeat(20)}${'0'.repeat(21)}`), ...Array.from({ length: 20 }, () => `${'0'.repeat(21)}${'2'.repeat(20)}0`), '000000000000000000000000000000000000000000'];
    const [diagonal] = groupOutlines(labelsOf(corners), undefined, [[1, 2]]);
    expect(diagonal!.kind === 'path' && diagonal!.contours.length).toBe(2);
    expect(area(diagonal)).toBeCloseTo(2 * 20 * 20, 6);
  });

  it('is null for a group the map does not have', () => {
    expect(groupOutlines(labelsOf(block), undefined, [[7]])).toEqual([null]);
  });
});

describe('fitting paint under a glow drawn over a shape', () => {
  it('takes the glow off what the shape shows before its background, so a shape that fades out is fitted to its own colour', () => {
    const w = 60;
    const h = 40;
    const bg = { r: 20, g: 20, b: 40 };
    const own = { r: 40, g: 120, b: 200 };
    const G = { r: 255, g: 163, b: 163 };
    const a = 0.6;
    const labels = new Int32Array(w * h);
    const alpha = new Float32Array(w * h);
    const opacity = new Float32Array(w * h);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const inside = x >= 5 && x < 55 && y >= 5 && y < 35;
        labels[i] = inside ? 1 : 0;
        alpha[i] = inside ? a : 0;
        opacity[i] = inside ? 0.1 + (0.5 * x) / w : 0;
        // The shape over the background at its opacity, the glow over that.
        const ch = (k: 'r' | 'g' | 'b') => {
          const under = inside ? bg[k] * (1 - a) + a * own[k] : bg[k];
          return Math.round(under + opacity[i]! * (G[k] - under));
        };
        data.set([ch('r'), ch('g'), ch('b'), 255], i * 4);
      }
    }
    const fit = (drawnOver: boolean) => fitPaint({ width: w, height: h, data }, labels, 1, own, { alpha, background: bg, glow: { opacity, color: G, drawnOver } }, { opacity: true });
    const drawn = fit(true);
    expect(drawn.candidates[0]!.fit).toEqual({ kind: 'solid', color: own, opacity: a });
    expect(drawn.candidates[0]!.p95).toBeLessThan(0.5);
    // Laid over the shape's own paint instead, under its opacity, the same flat colour misses.
    expect(fit(false).candidates[0]!.p95).toBeGreaterThan(2);
  });
});

describe('three-colour fits gathered in one pass', () => {
  it("pick each hinge at the sorted samples' quantile, and fit as fitLine does at it", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 60; trial++) {
      const n = 40 + Math.floor(rnd() * 800);
      const ts = Float64Array.from({ length: n }, () => (trial % 3 === 0 ? Math.floor(rnd() * 12) : rnd() * 600 - 100));
      const sorted = Float64Array.from(ts).sort();
      expect(quantiles(ts, HINGES)).toEqual(HINGES.map((q) => sorted[Math.min(n - 1, Math.floor(q * n))]));
      const withOpacity = trial % 2 === 0;
      const X: Targets = {
        cs: Float64Array.from({ length: n * 3 }, () => rnd() * 255),
        w: trial % 4 < 2 ? Float64Array.from({ length: n }, () => rnd()) : null,
        ...(withOpacity ? { as: Float64Array.from({ length: n }, () => rnd()), wa: Float64Array.from({ length: n }, () => rnd()), d2: 1000 } : {}),
      };
      // fitLine at every hinge, the lowest error kept.
      let want: { tm: number; sse: number; coef: number[][] } | null = null;
      for (const tm of quantiles(ts, HINGES)) {
        const r = fitLine(ts, X, tm);
        if (!want || r.sse < want.sse) want = { tm, ...r };
      }
      const got = bestHinge(ts, X);
      expect(got.tm).toBe(want!.tm);
      expect(got.sse).toBeCloseTo(want!.sse, 4);
      got.coef.forEach((c, k) => c.forEach((v, j) => expect(v).toBeCloseTo(want!.coef[k]![j]!, 6)));
    }
  });
});
