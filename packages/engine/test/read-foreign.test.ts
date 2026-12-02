import { describe, expect, it } from 'vitest';
import { SvgReadError, documentToSvg, svgToDocument, validateDocument } from '../src/index.ts';

const wrap = (body: string, attrs = 'viewBox="0 0 100 100"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

describe('svgToDocument on SVG from elsewhere', () => {
  it('reads a tracer\'s output: paths with fills, no Logo Rewind data', () => {
    const { document, warnings } = svgToDocument(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1088" height="875" viewBox="0 0 1088 875">
<path d="M0,0C329.39,0,658.79,0,993.17,0c34.94,0,64.89,0,94.83,0c0,291.67,0,583.33,0,875H0Z" fill="#FAF8F9"/>
<path d="M419.32,34.71c1.47,0,2.95,.01,4.43,.01L430 50Z" fill="#1C1B1E" transform="translate(2,3)"/>
</svg>`,
      { version: 'trace' },
    );
    expect(warnings).toEqual([]);
    expect(document.version).toBe('trace');
    expect(document.width).toBe(1088);
    expect(document.background).toBeNull();
    expect(document.shapes.map((s) => [s.id, s.order, s.paint])).toEqual([
      ['shape-1', 0, { kind: 'solid', color: { r: 250, g: 248, b: 249 }, opacity: 1 }],
      ['shape-2', 1, { kind: 'solid', color: { r: 28, g: 27, b: 30 }, opacity: 1 }],
    ]);
    const g = document.shapes[1]!.geometry;
    expect(g.kind === 'path' && g.contours[0]!.start).toEqual({ x: 421.32, y: 37.71 });
    expect(document.shapes[1]!.flat).toEqual(document.shapes[1]!.paint);
    expect(validateDocument(document)).toEqual([]);
  });

  it('moves a viewBox that does not start at 0,0 to the origin', () => {
    const { document } = svgToDocument(wrap('<circle cx="15" cy="25" r="5"/>', 'viewBox="10 20 50 50"'));
    expect(document.shapes[0]!.geometry).toEqual({ kind: 'circle', cx: 5, cy: 5, r: 5 });
    expect(document.shapes[0]!.paint).toEqual({ kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 });
  });

  it('inherits fill and opacity through groups and reads style attributes', () => {
    const { document, warnings } = svgToDocument(
      wrap('<g fill="red" fill-opacity="0.5" transform="translate(10 0)"><rect width="10" height="10" style="fill-opacity:0.5"/><circle cx="0" cy="0" r="2" style="fill: rgb(0,0,255)"/></g>'),
    );
    expect(warnings).toEqual([]);
    expect(document.shapes[0]).toMatchObject({
      geometry: { kind: 'rect', x: 10, y: 0, width: 10, height: 10, rotation: 0 },
      paint: { kind: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 0.5 },
    });
    expect(document.shapes[1]).toMatchObject({ geometry: { kind: 'circle', cx: 10 }, paint: { color: { r: 0, g: 0, b: 255 }, opacity: 0.5 } });
  });

  it('reads rect corner radii as SVG does', () => {
    const shapes = svgToDocument(
      wrap('<rect width="10" height="4" rx="3"/><rect width="10" height="4" ry="1"/><rect width="10" height="4" rx="0"/>'),
    ).document.shapes;
    expect(shapes[0]!.geometry).toMatchObject({ kind: 'roundedRect', rx: 3, ry: 2 });
    expect(shapes[1]!.geometry).toMatchObject({ kind: 'roundedRect', rx: 1, ry: 1 });
    expect(shapes[2]!.geometry).toMatchObject({ kind: 'rect' });
  });

  it('reads polygons as closed paths and polylines as open ones', () => {
    const shapes = svgToDocument(wrap('<polygon points="0,0 10,0 5,8"/><polyline points="0 0 1 1 2 0"/>')).document.shapes;
    expect(shapes[0]!.geometry).toMatchObject({ kind: 'path', contours: [{ closed: true, segments: [{}, {}] }] });
    expect(shapes[1]!.geometry).toMatchObject({ kind: 'path', contours: [{ closed: false }] });
  });

  it('follows gradient href chains and keeps box-unit gradients as the shape\'s own', () => {
    const { document } = svgToDocument(
      wrap(`<defs>
        <linearGradient id="base"><stop offset="0" stop-color="#000"/><stop offset="100%" stop-color="#fff" stop-opacity=".5"/></linearGradient>
        <linearGradient id="g" href="#base" x1="0.2" x2="80%"/>
      </defs><rect id="r" width="10" height="20" fill="url(#g)"/>`),
    );
    expect(document.shapes[0]!.paint).toEqual({
      kind: 'gradient',
      gradient: {
        kind: 'linear',
        x1: 0.2,
        y1: 0,
        x2: 0.8,
        y2: 0,
        stops: [
          { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
          { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 0.5 },
        ],
      },
    });
    expect(document.shapes[0]!.flat).toEqual({ kind: 'solid', color: { r: 128, g: 128, b: 128 }, opacity: 1 });
  });

  it('turns a user-space gradient into a shared one, placed by the element\'s transform', () => {
    const { document } = svgToDocument(
      wrap(`<radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="50" cy="50" r="40"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
        <circle cx="40" cy="50" r="10" fill="url(#glow)"/><circle cx="60" cy="50" r="10" fill="url(#glow)"/>
        <g transform="translate(5 0)"><circle cx="50" cy="20" r="5" fill="url(#glow)"/></g>`),
    );
    expect(document.gradients.map((g) => [g.id, g.gradient.transform])).toEqual([
      ['glow', undefined],
      ['glow-2', [1, 0, 0, 1, 5, 0]],
    ]);
    expect(document.shapes.map((s) => s.paint)).toEqual([
      { kind: 'shared', gradientId: 'glow' },
      { kind: 'shared', gradientId: 'glow' },
      { kind: 'shared', gradientId: 'glow-2' },
    ]);
    expect(validateDocument(document)).toEqual([]);
  });

  it('cuts a gradient to 3 stops, and treats a one-stop gradient as a solid colour', () => {
    const { document, warnings } = svgToDocument(
      wrap(`<linearGradient id="many"><stop offset="0"/><stop offset=".25" stop-color="red"/><stop offset=".5" stop-color="lime"/><stop offset="1" stop-color="blue"/></linearGradient>
        <linearGradient id="one"><stop offset="0" stop-color="red" stop-opacity="0.5"/></linearGradient>
        <rect width="10" height="10" fill="url(#many)"/><rect width="10" height="10" fill="url(#one)"/>`),
    );
    expect(warnings).toEqual(['A gradient with more than 3 stops was reduced to its first, middle and last stops']);
    const p = document.shapes[0]!.paint;
    expect(p.kind === 'gradient' && p.gradient.stops.map((s) => s.offset)).toEqual([0, 0.5, 1]);
    expect(document.shapes[1]!.paint).toEqual({ kind: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 0.5 });
  });

  it('warns about what the model can\'t hold', () => {
    const { document, warnings } = svgToDocument(
      wrap(`<style>.a{fill:red}</style><text>Hi</text><line x1="0" y1="0" x2="5" y2="5" stroke="black"/>
        <path d="M0 0 L10 0 L10 10 Z" stroke="red" clip-path="url(#c)"/><path d="M0 0 Lx"/>
        <rect width="5" height="5" fill="none"/><rect width="5" height="5" display="none"/>`),
    );
    expect(document.shapes).toHaveLength(1);
    expect(warnings).toEqual([
      'CSS in <style> was ignored; only style attributes are read',
      '<text> is not part of the model and was left out',
      'A <line> has no area and was left out',
      'The clip-path attribute was ignored',
      'Strokes were ignored; only fills are read',
      expect.stringMatching(/^A path with unreadable data was left out/),
    ]);
  });

  it('bakes a rotation into a box-unit gradient so it still lands on the same spot', () => {
    const { document } = svgToDocument(
      wrap(`<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0"/><stop offset="1" stop-color="#fff"/></linearGradient>
        <g transform="rotate(90 50 50)"><path d="M40 40 H60 V60 H40 Z" fill="url(#g)"/></g>`),
    );
    const p = document.shapes[0]!.paint;
    if (p.kind !== 'gradient') throw new Error('expected an own gradient');
    // Rotated a quarter turn, the gradient now runs top to bottom: its transform maps x to y.
    const t = p.gradient.transform!;
    expect(t[0]).toBeCloseTo(0, 9);
    expect(t[1]).toBeCloseTo(1, 9);
    expect(t[2]).toBeCloseTo(-1, 9);
    expect(t[3]).toBeCloseTo(0, 9);
    expect(validateDocument(document)).toEqual([]);
    // And it writes and reads back exactly from here on.
    expect(svgToDocument(documentToSvg(document)).document).toStrictEqual(document);
  });

  it('rejects files that are not SVG', () => {
    expect(() => svgToDocument('<html/>')).toThrow(SvgReadError);
    expect(() => svgToDocument('<svg xmlns="http://www.w3.org/2000/svg"/>')).toThrow(SvgReadError);
  });
});

describe('ids from elsewhere', () => {
  it('renames a shape whose id, or its own gradient\'s id, is already taken', () => {
    const { document } = svgToDocument(
      wrap(`<linearGradient id="a-paint"><stop offset="0"/><stop offset="1" stop-color="#fff"/></linearGradient>
        <rect id="a" width="5" height="5" fill="url(#a-paint)"/><rect id="a-paint" width="5" height="5"/><rect id="ok" width="5" height="5"/>`),
    );
    expect(document.shapes.map((s) => s.id)).toEqual(['shape-1', 'shape-2', 'ok']);
    expect(validateDocument(document)).toEqual([]);
  });
});
