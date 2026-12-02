import { describe, expect, it } from 'vitest';
import { validateDocument, type LogoDocument } from '../src/index.ts';
import { sampleDocument } from './sample-document.ts';

function errorsAfter(change: (doc: LogoDocument) => void): string[] {
  const doc = sampleDocument();
  change(doc);
  return validateDocument(doc);
}

describe('validateDocument', () => {
  it('accepts the sample document', () => {
    expect(validateDocument(sampleDocument())).toEqual([]);
  });

  it('allows 2 or 3 gradient stops only', () => {
    expect(errorsAfter((d) => d.gradients[0]!.gradient.stops.splice(1, 2))).toEqual([expect.stringContaining('needs 2 or 3 stops, has 1')]);
    expect(
      errorsAfter((d) => d.gradients[0]!.gradient.stops.push({ offset: 1, color: { r: 0, g: 0, b: 0 }, opacity: 0 })),
    ).toEqual([expect.stringContaining('needs 2 or 3 stops, has 4')]);
  });

  it('checks stop offsets, colours and opacities', () => {
    const errors = errorsAfter((d) => {
      const stops = d.gradients[0]!.gradient.stops;
      stops[1]!.offset = -0.1;
      stops[2]!.opacity = 1.5;
      stops[0]!.color = { r: 256, g: 0.5, b: 0 };
    });
    expect(errors.join('\n')).toMatch(/offset must be 0-1/);
    expect(errors.join('\n')).toMatch(/must not decrease/);
    expect(errors.join('\n')).toMatch(/opacity must be 0-1/);
    expect(errors.join('\n')).toMatch(/integers 0-255/);
  });

  it('rejects a gradient transform that cannot be inverted', () => {
    expect(errorsAfter((d) => (d.gradients[1]!.gradient.transform = [1, 2, 2, 4, 0, 0]))).toEqual([
      expect.stringContaining('must be invertible'),
    ]);
  });

  it('requires unique ids and orders, and references that resolve', () => {
    expect(errorsAfter((d) => (d.shapes[3]!.id = 'petal'))).toEqual([expect.stringContaining('"petal" is used twice')]);
    expect(errorsAfter((d) => (d.shapes[3]!.id = 'glow'))).toEqual([expect.stringContaining('"glow" is used twice')]);
    expect(errorsAfter((d) => (d.shapes[3]!.id = 'leaf-paint'))).toEqual([expect.stringContaining('"leaf-paint" is used twice')]);
    expect(errorsAfter((d) => (d.shapes[1]!.order = 2))).toEqual([expect.stringContaining('order 2 is used twice')]);
    expect(errorsAfter((d) => (d.shapes[0]!.paint = { kind: 'shared', gradientId: 'nope' }))).toEqual([
      expect.stringContaining('no shared gradient "nope"'),
    ]);
    expect(errorsAfter((d) => d.regions[0]!.shapeIds.push('ghost'))).toEqual([expect.stringContaining('no shape "ghost"')]);
    expect(errorsAfter((d) => (d.shapes[3]!.id = 'has space'))).toEqual([expect.stringContaining('must match')]);
  });

  it('checks geometry', () => {
    expect(errorsAfter((d) => (d.shapes[1]!.geometry = { kind: 'circle', cx: 0, cy: 0, r: 0 }))).toHaveLength(1);
    expect(
      errorsAfter((d) => (d.shapes[5]!.geometry = { kind: 'roundedRect', x: 0, y: 0, width: 10, height: 10, rx: 6, ry: 1, rotation: 0 })),
    ).toEqual([expect.stringContaining('at most half')]);
    expect(
      errorsAfter((d) => {
        const g = d.shapes[0]!.geometry;
        if (g.kind === 'path') g.contours[0]!.start.x = Number.NaN;
      }),
    ).toEqual([expect.stringContaining('start must be finite')]);
    expect(
      errorsAfter((d) => {
        const g = d.shapes[0]!.geometry;
        if (g.kind === 'path') g.contours = [];
      }),
    ).toEqual([expect.stringContaining('at least one contour')]);
  });

  it('checks label IDs and raster sizes', () => {
    expect(errorsAfter((d) => (d.shapes[0]!.labelId = 0))).toEqual([expect.stringContaining('1-65535')]);
    expect(errorsAfter((d) => (d.shapes[0]!.labelId = 70000))).toEqual([expect.stringContaining('1-65535')]);
    expect(
      errorsAfter((d) => {
        const l = d.layers[1]!;
        if (l.kind === 'labels') l.width = 9;
      }),
    ).toEqual([expect.stringContaining('wrong length')]);
  });

  it('checks edges values, image roles and the layers a region names', () => {
    expect(
      errorsAfter((d) => {
        const l = d.layers[2]!;
        if (l.kind === 'edges') l.data[5] = 3;
      }),
    ).toEqual([expect.stringContaining('0, 1 or 2')]);
    expect(
      errorsAfter((d) => {
        const l = d.layers[2]!;
        if (l.kind === 'edges') l.height = 5;
      }),
    ).toEqual([expect.stringContaining('wrong length')]);
    expect(
      errorsAfter((d) => {
        const l = d.layers[3]!;
        if (l.kind === 'image') l.role = 'two words';
      }),
    ).toEqual([expect.stringContaining('one word')]);
    expect(errorsAfter((d) => (d.regions[2]!.layerIds = ['nowhere']))).toEqual([expect.stringContaining('no layer "nowhere"')]);
  });

  it('checks separation warnings', () => {
    const warning = (d: LogoDocument) => {
      const l = d.layers[1]!;
      if (l.kind !== 'labels') throw new Error('expected the label map');
      return l.warnings!;
    };
    expect(
      errorsAfter((d) => {
        const w = warning(d)[0]!;
        if (w.kind === 'shading-order') w.labelIds = [1, 1];
      }),
    ).toEqual([expect.stringContaining('two different labels')]);
    expect(
      errorsAfter((d) => {
        const w = warning(d)[1]!;
        if (w.kind === 'texture') w.share = 1.5;
      }),
    ).toEqual([expect.stringContaining('share must be 0-1')]);
    expect(
      errorsAfter((d) => {
        const w = warning(d)[2]!;
        if (w.kind === 'sparkles') w.count = 0;
      }),
    ).toEqual([expect.stringContaining('positive integer')]);
    expect(errorsAfter((d) => (warning(d)[2]!.places[0]!.width = 0))).toEqual([expect.stringContaining('positive size')]);
  });

  it('rejects an own gradient on a shape with a flat bounding box', () => {
    expect(
      errorsAfter((d) => {
        d.shapes[2]!.geometry = {
          kind: 'path',
          fillRule: 'nonzero',
          contours: [{ start: { x: 0, y: 5 }, segments: [{ kind: 'line', to: { x: 10, y: 5 } }], closed: false }],
        };
      }),
    ).toEqual([expect.stringContaining('flat bounding box')]);
  });
});
