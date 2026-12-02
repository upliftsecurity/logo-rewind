// Hand-made logos for the small-size check's tests, laid out in target px:
// a document 1024 units across, framed edge to edge by two corner marks, so
// at a side of N device px one target px is 1024 / N units.
import {
  checkSmallSizes,
  type Bounds,
  type Color,
  type Geometry,
  type Gradient,
  type LogoDocument,
  type Paint,
  type Shape,
  type SmallSizeVersion,
  type SmallSizeView,
  type SmallSizeWarning,
  type SolidPaint,
} from '../src/index.ts';
import { rasterizer } from './measure-helpers.ts';

export const UNITS = 1024;
export const WHITE: Color = { r: 255, g: 255, b: 255 };
export const BLACK: Color = { r: 0, g: 0, b: 0 };

export function solidPaint(c: Color, opacity = 1): SolidPaint {
  return { kind: 'solid', color: { ...c }, opacity };
}

export function grey(v: number): Color {
  return { r: v, g: v, b: v };
}

/** Shapes placed in target px at one side; `unit` is document units per target px. */
export class Layout {
  readonly side: number;
  readonly unit: number;
  readonly shapes: Shape[] = [];
  readonly gradients: LogoDocument['gradients'] = [];
  private order = 10;

  constructor(side: number) {
    this.side = side;
    this.unit = UNITS / side;
  }

  /** A shape, with geometry in document units. */
  add(geometry: Geometry, paint: Paint = solidPaint(BLACK), flat?: SolidPaint): Shape {
    const fallback = paint.kind === 'solid' ? paint : solidPaint(BLACK);
    const s: Shape = { id: `s${this.order}`, order: this.order++, geometry, paint, flat: flat ?? fallback };
    this.shapes.push(s);
    return s;
  }

  /** A rectangle in target px, turned by `degrees` about its centre. */
  rect(x: number, y: number, w: number, h: number, paint?: Paint, degrees = 0, flat?: SolidPaint): Shape {
    const u = this.unit;
    return this.add({ kind: 'rect', x: x * u, y: y * u, width: w * u, height: h * u, rotation: degrees }, paint, flat);
  }

  circle(cx: number, cy: number, r: number, paint?: Paint): Shape {
    const u = this.unit;
    return this.add({ kind: 'circle', cx: cx * u, cy: cy * u, r: r * u }, paint);
  }

  /** A polygon (one or more rings, even-odd) in target px. */
  polygon(rings: Array<Array<[number, number]>>, paint?: Paint): Shape {
    const u = this.unit;
    return this.add(
      {
        kind: 'path',
        fillRule: 'evenodd',
        contours: rings.map((ring) => ({
          start: { x: ring[0]![0] * u, y: ring[0]![1] * u },
          segments: ring.slice(1).map(([x, y]) => ({ kind: 'line' as const, to: { x: x * u, y: y * u } })),
          closed: true,
        })),
      },
      paint,
    );
  }

  /** A ring (annulus) in target px: outer radius r, line width w, as an even-odd path of two circles. */
  ring(cx: number, cy: number, r: number, w: number, paint?: Paint): Shape {
    const u = this.unit;
    const circle = (rad: number) => {
      const arc = (x: number, y: number) => ({ kind: 'arc' as const, rx: rad * u, ry: rad * u, rotation: 0, largeArc: false, sweep: true, to: { x: x * u, y: y * u } });
      return { start: { x: (cx + rad) * u, y: cy * u }, segments: [arc(cx - rad, cy), arc(cx + rad, cy)], closed: true };
    };
    return this.add({ kind: 'path', fillRule: 'evenodd', contours: [circle(r), circle(r - w)] }, paint);
  }

  /** A shared gradient placed in target px. */
  gradient(id: string, g: Gradient): Paint {
    const u = this.unit;
    const scaled: Gradient = g.kind === 'linear' ? { ...g, x1: g.x1 * u, y1: g.y1 * u, x2: g.x2 * u, y2: g.y2 * u } : { ...g, cx: g.cx * u, cy: g.cy * u, r: g.r * u };
    this.gradients.push({ id, gradient: scaled });
    return { kind: 'shared', gradientId: id };
  }

  /**
   * The document: the shapes, two corner marks that hold the frame to the
   * whole 1024 units, and a background colour (or none). The corner marks
   * are 1/64 of a target px: specks at every size.
   */
  document(background: Color | null = null): LogoDocument {
    const mark = UNITS / this.side / 64;
    const corner = (id: string, order: number, x: number, y: number): Shape => ({
      id,
      order,
      geometry: { kind: 'rect', x, y, width: mark, height: mark, rotation: 0 },
      paint: solidPaint(BLACK),
      flat: solidPaint(BLACK),
    });
    return {
      version: 'v-1',
      width: UNITS,
      height: UNITS,
      background,
      layers: [],
      gradients: [...this.gradients],
      shapes: [corner('corner-a', 1, 0, 0), corner('corner-b', 2, UNITS - mark, UNITS - mark), ...this.shapes],
      regions: [],
    };
  }
}

/** A size and density, by device px. */
export function sizeOf(side: number, density: 1 | 2): { size: number; density: 1 | 2 } {
  return { size: side / density, density };
}

/** Runs the check at one side, density 1 unless given, on white, in the given versions. */
export async function check(
  doc: LogoDocument,
  side: number,
  options: { density?: 1 | 2; versions?: SmallSizeVersion[]; backgrounds?: Color[]; refine?: 'marked' | 'all' | Bounds[] } = {},
): Promise<SmallSizeView[]> {
  const density = options.density ?? 1;
  const report = await checkSmallSizes(doc, {
    rasterizer,
    sizes: [side / density],
    densities: [density],
    backgrounds: options.backgrounds ?? [WHITE],
    versions: options.versions ?? ['gradient'],
    ...(options.refine ? { refine: options.refine } : {}),
  });
  return report.views;
}

/** The warnings of a view with a pixel inside `area` (target px), each with only its pixels there. */
export function warningsIn(view: SmallSizeView, area: Bounds, kinds: SmallSizeWarning['kind'][] = ['thin', 'gap']): SmallSizeWarning[] {
  const out: SmallSizeWarning[] = [];
  for (const w of view.warnings) {
    if (!kinds.includes(w.kind)) continue;
    const pixels = w.pixels.filter((p) => {
      const x = p % view.side;
      const y = Math.floor(p / view.side);
      return x >= area.x && y >= area.y && x < area.x + area.width && y < area.y + area.height;
    });
    if (pixels.length) out.push({ ...w, pixels });
  }
  return out.sort((a, b) => a.kind.localeCompare(b.kind) || a.pixels[0]! - b.pixels[0]!);
}
