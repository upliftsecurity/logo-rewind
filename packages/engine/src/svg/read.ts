import type {
  AcceptedSuggestion,
  Color,
  Constraint,
  Geometry,
  Glow,
  Gradient,
  GradientStop,
  LabelLayer,
  LabelPaint,
  LogoDocument,
  Matrix,
  MirrorAxis,
  Paint,
  PaintConstraint,
  PieceConstraintKind,
  PieceRef,
  RasterLayer,
  Region,
  SeparationWarning,
  Shape,
  SharedGradient,
  SolidPaint,
  SymmetryConstraint,
} from '../model/types.ts';
import { parseCssColor } from '../model/color.ts';
import { rotationCenter } from '../model/geometry.ts';
import { gradientInShapeSpace, ownGradientFromLogoSpace, ownGradientToLogoSpace } from '../model/gradient.ts';
import { IDENTITY, isIdentity, multiply, translation } from '../model/matrix.ts';
import { transformGeometry } from '../model/transform-geometry.ts';
import { ID_PATTERN, ownGradientElementId } from '../model/validate.ts';
import { decodeGreyPng, decodeLabelPng, decodePng } from '../image/png.ts';
import { decodeBase64 } from './base64.ts';
import { parsePathData } from './path-data.ts';
import { parseTransform } from './transform.ts';
import { parseXml, type XmlElement } from './xml.ts';
import { LR_NAMESPACE } from './namespace.ts';

export interface ReadResult {
  document: LogoDocument;
  /** What the SVG had that the model can't hold, and what was done about it. */
  warnings: string[];
}

export interface ReadOptions {
  /** Version id for an SVG that doesn't carry one (one not written by Logo Rewind). */
  version?: string;
}

export class SvgReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SvgReadError';
  }
}

const PLAIN_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

const localName = (name: string) => name.slice(name.indexOf(':') + 1);

interface Inherited {
  transform: Matrix;
  fill: string;
  fillOpacity: number;
  fillRule: 'nonzero' | 'evenodd';
  opacity: number;
  stroke: string;
}

/**
 * Reads an SVG into the document model. A file written by documentToSvg()
 * comes back exactly. Other SVG (a tracer's output, an editor's export) is
 * read as far as the model allows: filled paths and basic shapes, solid and
 * gradient fills, transforms (baked into the geometry). Anything else is left
 * out with a warning.
 */
export function svgToDocument(svg: string, options: ReadOptions = {}): ReadResult {
  const root = parseXml(svg);
  if (localName(root.name) !== 'svg') throw new SvgReadError(`The root element is <${root.name}>, not <svg>`);
  return new Reader(root, options).read();
}

class Reader {
  private readonly warnings = new Set<string>();
  private readonly lr: string | null;
  private readonly gradientsById = new Map<string, XmlElement>();
  private readonly shared: SharedGradient[] = [];
  private readonly sharedKeys = new Map<string, string>();
  private readonly shapes: Shape[] = [];
  private readonly glows: Glow[] = [];
  private readonly usedIds = new Set<string>();
  private width = 0;
  private height = 0;

  private readonly root: XmlElement;
  private readonly options: ReadOptions;

  constructor(root: XmlElement, options: ReadOptions) {
    this.root = root;
    this.options = options;
    let prefix: string | null = null;
    for (const [k, v] of root.attributes) if (k.startsWith('xmlns:') && v === LR_NAMESPACE) prefix = k.slice(6);
    this.lr = prefix;
  }

  private warn(message: string): void {
    this.warnings.add(message);
  }

  private lrAttr(el: XmlElement, name: string): string | undefined {
    return this.lr === null ? undefined : el.attributes.get(`${this.lr}:${name}`);
  }

  private isLr(el: XmlElement, name: string): boolean {
    return this.lr !== null && el.name === `${this.lr}:${name}`;
  }

  /** A length attribute: plain numbers exactly, px allowed, other units warned about. */
  private length(value: string | undefined, fallback: number, percentOf?: number): number {
    if (value === undefined) return fallback;
    const v = value.trim();
    if (PLAIN_NUMBER.test(v)) return Number(v);
    if (v.endsWith('%') && percentOf !== undefined) return (parseFloat(v) / 100) * percentOf;
    const n = parseFloat(v);
    if (!Number.isFinite(n)) {
      this.warn(`Unreadable length "${value}" was treated as ${fallback}`);
      return fallback;
    }
    if (!v.endsWith('px') && !PLAIN_NUMBER.test(v)) this.warn(`Length "${value}" was read as ${n} px`);
    return n;
  }

  read(): ReadResult {
    const root = this.root;
    let rootTransform: Matrix = IDENTITY;
    const viewBox = root.attributes.get('viewBox');
    if (viewBox) {
      const parts = viewBox.trim().split(/[\s,]+/).map(Number);
      if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p)) || !(parts[2]! > 0 && parts[3]! > 0)) {
        throw new SvgReadError(`Unreadable viewBox "${viewBox}"`);
      }
      const [minX, minY, w, h] = parts as [number, number, number, number];
      this.width = w;
      this.height = h;
      if (minX !== 0 || minY !== 0) rootTransform = translation(-minX, -minY);
    } else {
      this.width = this.length(root.attributes.get('width'), NaN);
      this.height = this.length(root.attributes.get('height'), NaN);
      if (!(this.width > 0 && this.height > 0)) throw new SvgReadError('The SVG has neither a viewBox nor a width and height');
    }

    this.collectGradients(root);
    // Shared gradients are listed in file order, used or not, so a document's own list comes back as it was.
    if (this.lr !== null) {
      for (const el of this.gradientsById.values()) {
        if (this.lrAttr(el, 'owner') === undefined && el.attributes.get('gradientUnits') === 'userSpaceOnUse') {
          this.sharedGradientFor(el.attributes.get('id')!, IDENTITY);
        }
      }
    }

    const inherited: Inherited = {
      transform: rootTransform,
      fill: 'black',
      fillOpacity: 1,
      fillRule: 'nonzero',
      opacity: 1,
      stroke: 'none',
    };
    let layers: RasterLayer[] = [];
    let regions: Region[] = [];
    let accepted: AcceptedSuggestion[] = [];
    for (const child of root.children) {
      if (child.type !== 'element') continue;
      if (localName(child.name) === 'metadata') {
        layers = this.readLayers(child);
        regions = this.readRegions(child);
        accepted = this.readAccepted(child);
      }
    }
    this.walk(root, inherited, true);

    const bg = this.lrAttr(root, 'background');
    let background: Color | null = null;
    if (bg !== undefined) {
      const c = parseCssColor(bg);
      if (c) background = c.color;
      else this.warn(`Unreadable background colour "${bg}"`);
    }
    const document: LogoDocument = {
      version: this.lrAttr(root, 'version') ?? this.options.version ?? 'imported',
      width: this.width,
      height: this.height,
      background,
      layers,
      gradients: this.shared,
      shapes: this.shapes,
      regions,
    };
    // Each glow over the shapes the file has, each named once.
    const shapeIds = new Set(this.shapes.map((sh) => sh.id));
    const glows = this.glows.flatMap((g) => {
      const named = [...new Set(g.shapeIds)];
      const kept = named.filter((id) => shapeIds.has(id));
      if (kept.length < named.length) this.warn(`The glow "${g.id}" names shapes the file doesn't have${kept.length ? ', which were left out' : ', and was left out'}`);
      return kept.length ? [{ ...g, shapeIds: kept }] : [];
    });
    if (glows.length) document.glows = glows;
    if (accepted.length) document.accepted = accepted;
    return { document, warnings: [...this.warnings] };
  }

  private collectGradients(el: XmlElement): void {
    for (const child of el.children) {
      if (child.type !== 'element') continue;
      const name = localName(child.name);
      if ((name === 'linearGradient' || name === 'radialGradient') && child.attributes.has('id')) {
        this.gradientsById.set(child.attributes.get('id')!, child);
      }
      this.collectGradients(child);
    }
  }

  // -------------------------------------------------------------------------
  // Metadata

  private readLayers(metadata: XmlElement): RasterLayer[] {
    const layers: RasterLayer[] = [];
    for (const group of metadata.children) {
      if (group.type !== 'element' || !this.isLr(group, 'layers')) continue;
      for (const el of group.children) {
        if (el.type !== 'element' || !this.isLr(el, 'layer')) continue;
        const a = el.attributes;
        const id = this.lrAttr(el, 'id') ?? `layer-${layers.length + 1}`;
        const bounds = {
          x: this.length(a.get('x'), 0),
          y: this.length(a.get('y'), 0),
          width: this.length(a.get('width'), NaN),
          height: this.length(a.get('height'), NaN),
        };
        const href = a.get('href') ?? '';
        const m = /^data:image\/png;base64,(.*)$/s.exec(href);
        if (!m) {
          this.warn(`Layer "${id}" has no PNG data and was left out`);
          continue;
        }
        const bytes = decodeBase64(m[1]!);
        const pw = Number(a.get('pixel-width'));
        const ph = Number(a.get('pixel-height'));
        if (a.get('kind') === 'labels') {
          const labels = decodeLabelPng(bytes);
          if (labels.width !== pw || labels.height !== ph) throw new SvgReadError(`Layer "${id}" has the wrong pixel size`);
          const layer: LabelLayer = { kind: 'labels', id, bounds, width: labels.width, height: labels.height, data: labels.data };
          const paints = this.readLabelPaints(el, id);
          if (paints) layer.paints = paints;
          const warnings = this.readWarnings(el, id);
          if (warnings) layer.warnings = warnings;
          layers.push(layer);
        } else if (a.get('kind') === 'image') {
          const image = decodePng(bytes);
          if (image.width !== pw || image.height !== ph) throw new SvgReadError(`Layer "${id}" has the wrong pixel size`);
          const role = a.get('role');
          layers.push(role === undefined ? { kind: 'image', id, bounds, image } : { kind: 'image', id, role, bounds, image });
        } else if (a.get('kind') === 'edges') {
          const edges = decodeGreyPng(bytes);
          if (edges.width !== pw || edges.height !== ph) throw new SvgReadError(`Layer "${id}" has the wrong pixel size`);
          layers.push({ kind: 'edges', id, bounds, width: edges.width, height: edges.height, data: edges.data });
        } else {
          this.warn(`Layer "${id}" is of an unknown kind and was left out`);
        }
      }
    }
    return layers;
  }

  /** A label layer's lr:warnings, or undefined when it has none. */
  private readWarnings(layer: XmlElement, layerId: string): SeparationWarning[] | undefined {
    const group = layer.children.find((c): c is XmlElement => c.type === 'element' && this.isLr(c, 'warnings'));
    if (!group) return undefined;
    const warnings: SeparationWarning[] = [];
    for (const el of group.children) {
      if (el.type !== 'element' || !this.isLr(el, 'warning')) continue;
      const a = el.attributes;
      const numbers = (a.get('places') ?? '').split(/\s+/).filter(Boolean).map(Number);
      const places = [];
      for (let k = 0; k + 3 < numbers.length; k += 4) {
        places.push({ x: numbers[k]!, y: numbers[k + 1]!, width: numbers[k + 2]!, height: numbers[k + 3]! });
      }
      const kind = a.get('kind');
      const labels = (a.get('labels') ?? '').split(/\s+/).filter(Boolean).map(Number);
      if (numbers.length % 4 !== 0) {
        this.warn(`A warning on layer "${layerId}" has incomplete places and was left out`);
      } else if (kind === 'shading-order' && labels.length === 2) {
        warnings.push({ kind, labelIds: [labels[0]!, labels[1]!], places });
      } else if (kind === 'texture' && a.has('share')) {
        warnings.push({ kind, share: Number(a.get('share')), places });
      } else if (kind === 'sparkles' && a.has('count')) {
        warnings.push({ kind, count: Number(a.get('count')), places });
      } else {
        this.warn(`A warning on layer "${layerId}" is incomplete or of an unknown kind and was left out`);
      }
    }
    return warnings;
  }

  /** A label layer's lr:paints, or undefined when it has none. */
  private readLabelPaints(layer: XmlElement, layerId: string): LabelPaint[] | undefined {
    const group = layer.children.find((c): c is XmlElement => c.type === 'element' && this.isLr(c, 'paints'));
    if (!group) return undefined;
    const paints: LabelPaint[] = [];
    for (const el of group.children) {
      if (el.type !== 'element' || !this.isLr(el, 'paint')) continue;
      const a = el.attributes;
      const where = `Layer "${layerId}" paint of label ${a.get('label') ?? '?'}`;
      const solid = (hex: string | undefined, opacity: string | undefined): SolidPaint | null => {
        const c = hex === undefined ? null : parseCssColor(hex);
        return c ? { kind: 'solid', color: c.color, opacity: opacity === undefined ? 1 : Number(opacity) } : null;
      };
      const flat = solid(a.get('flat'), a.get('flat-opacity'));
      let fit: SolidPaint | Gradient | null = solid(a.get('fit'), a.get('fit-opacity'));
      if (!fit) {
        const g = el.children.find(
          (c): c is XmlElement => c.type === 'element' && (localName(c.name) === 'linearGradient' || localName(c.name) === 'radialGradient'),
        );
        const resolved = g ? this.resolveGradient(g) : null;
        if (resolved?.kind === 'gradient') fit = resolved.gradient;
      }
      const kind = a.get('kind');
      if (!flat || !fit || (kind !== 'solid' && kind !== 'fade' && kind !== 'complex')) {
        this.warn(`${where} is incomplete and was left out`);
        continue;
      }
      paints.push({
        labelId: Number(a.get('label')),
        flat,
        kind,
        fit,
        fitMean: Number(a.get('fit-mean')),
        fitP95: Number(a.get('fit-p95')),
      });
    }
    return paints;
  }

  /** The accepted suggestions (lr:accepted), in id order; one that is incomplete or of an unknown kind is left out with a warning. */
  private readAccepted(metadata: XmlElement): AcceptedSuggestion[] {
    const out: AcceptedSuggestion[] = [];
    const kinds: readonly string[] = ['direction', 'parallel', 'perpendicular', 'line', 'circle', 'ellipse', 'radius', 'centre', 'width', 'corner', 'on', 'centred', 'missing-gap'];
    // Pieces, four numbers each, separated by commas; null where any is malformed.
    const piecesOf = (text: string | undefined): PieceRef[] | null => {
      const ps = (text ?? '').split(',').map((part) => {
        const v = part.trim().split(/\s+/).map(Number);
        return v.length === 4 && v.every(Number.isFinite) ? { labels: [v[0]!, v[1]!] as [number, number], at: { x: v[2]!, y: v[3]! } } : null;
      });
      return ps.length && ps.every((p) => p) ? (ps as PieceRef[]) : null;
    };
    const labelsOf = (text: string | undefined): number[] | null => {
      const ls = (text ?? '').trim().split(/\s+/).filter(Boolean).map(Number);
      return ls.length && ls.every((l) => Number.isInteger(l)) ? ls : null;
    };
    for (const group of metadata.children) {
      if (group.type !== 'element' || !this.isLr(group, 'accepted')) continue;
      for (const el of group.children) {
        if (el.type !== 'element' || !this.isLr(el, 'suggestion')) continue;
        const id = this.lrAttr(el, 'id');
        const label = el.attributes.get('label');
        const constraints: Constraint[] = [];
        let ok = id !== undefined && label !== undefined;
        for (const c of el.children) {
          if (c.type !== 'element' || !this.isLr(c, 'constraint')) continue;
          const kind = c.attributes.get('kind') ?? '';
          if (kind === 'paint' || kind === 'mirror' || kind === 'turn') {
            const s = kind === 'paint' ? this.readPaintConstraint(c) : readSymmetry(kind, c.attributes);
            if (s) constraints.push(s);
            else ok = false;
            continue;
          }
          if (kind === 'centred') {
            const axis = c.attributes.get('axis');
            const shapes = labelsOf(c.attributes.get('shapes'));
            const onto = labelsOf(c.attributes.get('onto'));
            const ps = c.attributes.has('pieces') ? piecesOf(c.attributes.get('pieces')) : undefined;
            if ((axis !== 'vertical' && axis !== 'horizontal') || !shapes || !onto || ps === null) ok = false;
            else constraints.push({ kind, axis, shapes, onto, ...(ps ? { pieces: ps } : {}) });
            continue;
          }
          const ps = piecesOf(c.attributes.get('pieces'));
          if (!kinds.includes(kind) || !ps) {
            ok = false;
            continue;
          }
          if (kind === 'direction') {
            const angle = Number(c.attributes.get('angle'));
            if (angle !== 0 && angle !== 45 && angle !== 90 && angle !== 135) ok = false;
            else constraints.push({ kind, angle, pieces: ps });
          } else if (kind === 'on') {
            const onto = piecesOf(c.attributes.get('onto'));
            if (!onto) ok = false;
            else constraints.push({ kind, pieces: ps, onto });
          } else if (kind === 'missing-gap') {
            const front = Number(c.attributes.get('front'));
            const behind = Number(c.attributes.get('behind'));
            if (!Number.isInteger(front) || !Number.isInteger(behind) || ps.length !== 2) ok = false;
            else constraints.push({ kind, front, behind, pieces: [ps[0]!, ps[1]!] });
          } else constraints.push({ kind: kind as PieceConstraintKind, pieces: ps });
        }
        if (!ok || !constraints.length) {
          this.warn(`The accepted suggestion "${id ?? '?'}" is incomplete or of an unknown kind and was left out`);
          continue;
        }
        out.push({ id: id!, label: label!, constraints });
      }
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * A mirrored paint (an lr:constraint of kind paint): its `axes` and
   * `shapes`, `glow` where it is a glow's, and what they were painted with
   * before, where it is kept: an lr:was for each shape, its flat colour and
   * its paint (a colour, or a gradient element inside it), or the glow's
   * gradient elements, in box units. Null where any is missing or malformed.
   */
  private readPaintConstraint(c: XmlElement): PaintConstraint | null {
    const a = c.attributes;
    const words = (v: string | undefined) => (v ?? '').trim().split(/\s+/).filter(Boolean);
    const axes = words(a.get('axes'));
    const shapes = words(a.get('shapes')).map(Number);
    if (!axes.length || axes.some((x) => x !== 'vertical' && x !== 'horizontal') || !shapes.length || shapes.some((l) => !Number.isInteger(l))) return null;
    const glow = a.get('glow') === 'true';
    const out: PaintConstraint = { kind: 'paint', axes: axes as MirrorAxis[], shapes, ...(glow ? { glow: true as const } : {}) };
    const kids = c.children.filter((k): k is XmlElement => k.type === 'element');
    if (!kids.length) return out;
    const isGradient = (k: XmlElement) => localName(k.name) === 'linearGradient' || localName(k.name) === 'radialGradient';
    const gradientOf = (k: XmlElement | undefined): Gradient | null => {
      const r = k ? this.resolveGradient(k) : null;
      return r?.kind === 'gradient' ? r.gradient : null;
    };
    const solid = (hex: string | undefined, opacity: string | undefined): SolidPaint | null => {
      const col = hex === undefined ? null : parseCssColor(hex);
      return col ? { kind: 'solid', color: col.color, opacity: opacity === undefined ? 1 : Number(opacity) } : null;
    };
    if (glow) {
      const gradients = kids.filter(isGradient).map(gradientOf);
      return gradients.length && gradients.every((g) => g) ? { ...out, was: { gradients: gradients as Gradient[] } } : null;
    }
    const was = kids
      .filter((k) => this.isLr(k, 'was'))
      .map((w) => {
        const flat = solid(w.attributes.get('flat'), w.attributes.get('flat-opacity'));
        const gradient = w.attributes.has('paint') ? null : gradientOf(w.children.find((k): k is XmlElement => k.type === 'element' && isGradient(k)));
        const paint = gradient ? ({ kind: 'gradient', gradient } as const) : solid(w.attributes.get('paint'), w.attributes.get('paint-opacity'));
        return flat && paint ? { paint, flat } : null;
      });
    return was.length === shapes.length && was.every((w) => w) ? { ...out, was: { shapes: was as NonNullable<(typeof was)[number]>[] } } : null;
  }

  private readRegions(metadata: XmlElement): Region[] {
    const regions: Region[] = [];
    const words = (v: string | undefined) => (v ?? '').split(/\s+/).filter(Boolean);
    for (const group of metadata.children) {
      if (group.type !== 'element' || !this.isLr(group, 'regions')) continue;
      for (const el of group.children) {
        if (el.type !== 'element' || !this.isLr(el, 'region')) continue;
        const a = el.attributes;
        const region: Region = {
          id: this.lrAttr(el, 'id') ?? `region-${regions.length + 1}`,
          flags: words(a.get('flags')),
          shapeIds: words(a.get('shapes')),
          labelIds: words(a.get('labels')).map(Number),
        };
        const layers = a.get('layers');
        if (layers !== undefined) region.layerIds = words(layers);
        regions.push(region);
      }
    }
    return regions;
  }

  // -------------------------------------------------------------------------
  // Drawing elements

  private styleOf(el: XmlElement): Map<string, string> {
    const props = new Map<string, string>();
    for (const name of ['fill', 'fill-opacity', 'fill-rule', 'opacity', 'stroke', 'display', 'visibility', 'stop-color', 'stop-opacity']) {
      const v = el.attributes.get(name);
      if (v !== undefined) props.set(name, v.trim());
    }
    const style = el.attributes.get('style');
    if (style) {
      for (const decl of style.split(';')) {
        const i = decl.indexOf(':');
        if (i > 0) props.set(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
      }
    }
    return props;
  }

  private inherit(el: XmlElement, parent: Inherited, isRoot: boolean): Inherited | null {
    const s = this.styleOf(el);
    if (s.get('display') === 'none') return null;
    const t = el.attributes.get('transform');
    let transform = parent.transform;
    if (t && !isRoot) {
      try {
        transform = multiply(parent.transform, parseTransform(t));
      } catch {
        this.warn(`Unreadable transform "${t}"; the element was left out`);
        return null;
      }
    }
    const fillRule = s.get('fill-rule');
    return {
      transform,
      fill: s.get('fill') ?? parent.fill,
      fillOpacity: s.has('fill-opacity') ? this.opacityValue(s.get('fill-opacity')!) : parent.fillOpacity,
      fillRule: fillRule === 'evenodd' || fillRule === 'nonzero' ? fillRule : parent.fillRule,
      opacity: parent.opacity * (s.has('opacity') ? this.opacityValue(s.get('opacity')!) : 1),
      stroke: s.get('stroke') ?? parent.stroke,
    };
  }

  private opacityValue(v: string): number {
    const n = v.endsWith('%') ? parseFloat(v) / 100 : Number(v);
    if (!Number.isFinite(n)) return 1;
    return n < 0 ? 0 : n > 1 ? 1 : n; // not Math.max/min, which turn -0 into 0
  }

  private walk(el: XmlElement, parent: Inherited, isRoot = false): void {
    const state = this.inherit(el, parent, isRoot);
    if (!state) return;
    for (const child of el.children) {
      if (child.type !== 'element') continue;
      const name = localName(child.name);
      if (child.name.includes(':') && !child.name.startsWith('svg:')) continue; // other namespaces
      switch (name) {
        case 'g':
        case 'a':
          if (name === 'g' && this.lrAttr(child, 'glow') !== undefined) {
            this.glow(child, state);
            break;
          }
          if (child.attributes.has('opacity') || this.styleOf(child).has('opacity')) {
            this.warn('Group opacity was applied to each shape in the group separately');
          }
          this.walk(child, state);
          break;
        case 'svg':
          this.warn('A nested <svg> was read without its own viewport');
          this.walk(child, state);
          break;
        case 'path':
        case 'circle':
        case 'ellipse':
        case 'rect':
        case 'polygon':
        case 'polyline':
          this.shape(child, state);
          break;
        case 'line':
          this.warn('A <line> has no area and was left out');
          break;
        case 'style':
          this.warn('CSS in <style> was ignored; only style attributes are read');
          break;
        case 'defs':
        case 'metadata':
        case 'title':
        case 'desc':
        case 'linearGradient':
        case 'radialGradient':
          break;
        default:
          this.warn(`<${name}> is not part of the model and was left out`);
      }
    }
  }

  private shape(el: XmlElement, parent: Inherited): void {
    const state = this.inherit(el, parent, false);
    if (!state) return;
    const s = this.styleOf(el);
    if (s.get('visibility') === 'hidden' || s.get('visibility') === 'collapse') return;
    for (const attr of ['clip-path', 'mask', 'filter']) {
      if (el.attributes.has(attr)) this.warn(`The ${attr} attribute was ignored`);
    }
    if (state.stroke !== 'none') this.warn('Strokes were ignored; only fills are read');
    if (state.fill === 'none') return;

    const base = this.baseGeometry(el, state.fillRule);
    if (!base) return;

    // A rotation about the shape's own centre, as documentToSvg() writes it, is kept exactly.
    let geometry: Geometry = base;
    let transform = state.transform;
    // The coordinates the element draws in, kept rotation included: where SVG
    // places a userSpaceOnUse gradient.
    const elementSpace = state.transform;
    const own = el.attributes.get('transform');
    if ((base.kind === 'ellipse' || base.kind === 'rect' || base.kind === 'roundedRect') && own && isIdentity(parent.transform)) {
      const m = /^\s*rotate\(\s*([^\s,()]+)[\s,]+([^\s,()]+)[\s,]+([^\s,()]+)\s*\)\s*$/.exec(own);
      if (m && [m[1], m[2], m[3]].every((x) => PLAIN_NUMBER.test(x!))) {
        const c = rotationCenter(base);
        if (Number(m[2]) === c.x && Number(m[3]) === c.y) {
          geometry = { ...base, rotation: Number(m[1]) };
          transform = IDENTITY;
        }
      }
    }
    const baked = transformGeometry(geometry, transform);
    const opacity = state.fillOpacity * state.opacity;
    let paint: Paint | null;
    try {
      paint = this.paint(state.fill, opacity, geometry, baked, transform, elementSpace, el.attributes.get('id'));
    } catch (e) {
      this.warn(`A shape whose gradient could not be placed was left out (${(e as Error).message})`);
      return;
    }
    if (!paint) return;
    const fitted = paint.kind === 'gradient' ? null : this.fitted(el, geometry, baked, transform, elementSpace);

    const order = this.lrAttr(el, 'order');
    const shape: Shape = {
      id: this.shapeId(el.attributes.get('id'), paint.kind === 'gradient' || fitted !== null),
      order: order !== undefined && PLAIN_NUMBER.test(order) ? Number(order) : this.shapes.length,
      geometry: baked,
      paint,
      flat: this.flat(el, paint),
    };
    if (fitted) shape.fitted = fitted;
    const label = this.lrAttr(el, 'label');
    if (label !== undefined) shape.labelId = Number(label);
    this.shapes.push(shape);
  }

  /**
   * The fitted gradient a shape not painted with its own gradient keeps, as
   * documentToSvg() writes it: the gradient its own would be (<id>-paint,
   * lr:owner naming it, in box units), which its fill doesn't use. Null when
   * it has none.
   */
  private fitted(el: XmlElement, geometry: Geometry, baked: Geometry, transform: Matrix, elementSpace: Matrix): Gradient | null {
    const id = el.attributes.get('id');
    const g = id === undefined ? undefined : this.gradientsById.get(ownGradientElementId(id));
    if (id === undefined || !g || this.lrAttr(g, 'owner') !== id || this.lrAttr(g, 'shared') !== undefined || g.attributes.get('gradientUnits') !== 'objectBoundingBox') return null;
    const p = this.paint(`url(#${ownGradientElementId(id)})`, 1, geometry, baked, transform, elementSpace, id);
    if (p?.kind === 'gradient') return p.gradient;
    this.warn(`The fitted gradient of shape "${id}" can't be read as one and was left out`);
    return null;
  }

  /**
   * A glow as documentToSvg() writes it: a group naming the shapes it lies
   * over in lr:glow, holding its outline once per gradient, each filled with
   * one. Its outline is read from the first.
   */
  private glow(el: XmlElement, parent: Inherited): void {
    const id = el.attributes.get('id');
    const parts = el.children.filter((c): c is XmlElement => c.type === 'element');
    const where = `The glow "${id ?? ''}"`;
    if (!isIdentity(parent.transform) || el.attributes.has('transform') || parts.some((p) => p.attributes.has('transform'))) {
      this.warn(`${where} is turned or moved, which a glow can't be, and was left out`);
      return;
    }
    const geometry = parts.length ? this.baseGeometry(parts[0]!, this.styleOf(parts[0]!).get('fill-rule') === 'evenodd' ? 'evenodd' : 'nonzero') : null;
    const gradientIds: string[] = [];
    for (const p of parts) {
      const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(this.styleOf(p).get('fill') ?? '');
      const g = url ? this.gradientsById.get(url[1]!) : undefined;
      if (g && this.lrAttr(g, 'owner') === undefined && g.attributes.get('gradientUnits') === 'userSpaceOnUse') gradientIds.push(this.sharedGradientFor(url![1]!, IDENTITY));
      else this.warn(`${where} has a part not filled with a shared gradient, which was left out`);
    }
    if (!id || !ID_PATTERN.test(id) || this.usedIds.has(id) || !geometry || !gradientIds.length) {
      this.warn(`${where} is incomplete and was left out`);
      return;
    }
    this.usedIds.add(id);
    this.glows.push({ id, shapeIds: (this.lrAttr(el, 'glow') ?? '').split(/\s+/).filter(Boolean), geometry, gradientIds });
  }

  /**
   * The file's id if it is usable and unclaimed, otherwise shape-N. A shape
   * with its own gradient also claims that gradient's SVG id (<id>-paint),
   * as validateDocument() requires; in a Logo Rewind file the gradient
   * already there under that id is its own (lr:owner).
   */
  private shapeId(id: string | undefined, ownGradient: boolean): string {
    const free = (c: string) => {
      if (this.usedIds.has(c) || this.gradientsById.has(c)) return false;
      if (!ownGradient) return true;
      const paintId = ownGradientElementId(c);
      const existing = this.gradientsById.get(paintId);
      return !this.usedIds.has(paintId) && (!existing || this.lrAttr(existing, 'owner') === c);
    };
    let chosen = id && ID_PATTERN.test(id) && free(id) ? id : undefined;
    for (let n = this.shapes.length + 1; !chosen; n++) if (free(`shape-${n}`)) chosen = `shape-${n}`;
    this.usedIds.add(chosen);
    if (ownGradient) this.usedIds.add(ownGradientElementId(chosen));
    return chosen;
  }

  private baseGeometry(el: XmlElement, fillRule: 'nonzero' | 'evenodd'): Geometry | null {
    const a = el.attributes;
    const num = (name: string, fallback = 0, percentOf?: number) => this.length(a.get(name), fallback, percentOf);
    switch (localName(el.name)) {
      case 'path': {
        try {
          const contours = parsePathData(a.get('d') ?? '');
          if (contours.length === 0) return null;
          return { kind: 'path', contours, fillRule };
        } catch (e) {
          this.warn(`A path with unreadable data was left out (${(e as Error).message})`);
          return null;
        }
      }
      case 'circle': {
        const r = num('r', 0, Math.hypot(this.width, this.height) / Math.SQRT2);
        if (!(r > 0)) return null;
        return { kind: 'circle', cx: num('cx', 0, this.width), cy: num('cy', 0, this.height), r };
      }
      case 'ellipse': {
        const rx = num('rx', 0, this.width);
        const ry = num('ry', 0, this.height);
        if (!(rx > 0 && ry > 0)) return null;
        return { kind: 'ellipse', cx: num('cx', 0, this.width), cy: num('cy', 0, this.height), rx, ry, rotation: 0 };
      }
      case 'rect': {
        const width = num('width', 0, this.width);
        const height = num('height', 0, this.height);
        if (!(width > 0 && height > 0)) return null;
        const x = num('x', 0, this.width);
        const y = num('y', 0, this.height);
        const rxAttr = a.get('rx');
        const ryAttr = a.get('ry');
        let rx = rxAttr !== undefined && rxAttr !== 'auto' ? num('rx', 0, this.width) : undefined;
        let ry = ryAttr !== undefined && ryAttr !== 'auto' ? num('ry', 0, this.height) : undefined;
        rx ??= ry ?? 0;
        ry ??= rx;
        rx = Math.min(rx, width / 2);
        ry = Math.min(ry, height / 2);
        if (rx > 0 && ry > 0) return { kind: 'roundedRect', x, y, width, height, rx, ry, rotation: 0 };
        return { kind: 'rect', x, y, width, height, rotation: 0 };
      }
      case 'polygon':
      case 'polyline': {
        const nums = (a.get('points') ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
        if (nums.length < 4 || nums.some((v) => !Number.isFinite(v))) return null;
        const pts = [];
        for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i]!, y: nums[i + 1]! });
        return {
          kind: 'path',
          fillRule,
          contours: [
            {
              start: pts[0]!,
              segments: pts.slice(1).map((p) => ({ kind: 'line' as const, to: p })),
              closed: localName(el.name) === 'polygon',
            },
          ],
        };
      }
      default:
        return null;
    }
  }

  // -------------------------------------------------------------------------
  // Paint

  /**
   * `transform` is what is baked into the geometry; `elementSpace` is the
   * element's own coordinates, which also hold a rotation the geometry keeps.
   */
  private paint(
    fill: string,
    opacity: number,
    geometry: Geometry,
    baked: Geometry,
    transform: Matrix,
    elementSpace: Matrix,
    elementId: string | undefined,
  ): Paint | null {
    const url = /^url\(\s*['"]?#([^'")]+)['"]?\s*\)/.exec(fill);
    if (url) {
      const el = this.gradientsById.get(url[1]!);
      if (!el) {
        this.warn(`Fill refers to a missing gradient "#${url[1]}"; the shape was left out`);
        return null;
      }
      const copyOf = this.lrAttr(el, 'shared');
      if (copyOf !== undefined && opacity === 1) {
        const id = this.sharedCopied(el, copyOf, elementId, geometry);
        if (id !== null) return { kind: 'shared', gradientId: id };
        this.warn(`A turned shape's copy of the shared gradient "${copyOf}" no longer matches it, and was read as it draws`);
      }
      const g = this.resolveGradient(el);
      if (g.kind === 'none') return null;
      if (g.kind === 'solid') return { kind: 'solid', color: g.color, opacity: g.opacity * opacity };
      if (opacity < 1) {
        // The model has no element opacity: fold it into the stops.
        if (g.units === 'userSpaceOnUse') {
          this.warn('A see-through shape on a shared gradient was given its own copy of the gradient');
        }
        g.gradient = { ...g.gradient, stops: g.gradient.stops.map((s) => ({ ...s, opacity: s.opacity * opacity })) };
      }
      if (g.units === 'objectBoundingBox') {
        // Box units are relative to the shape as written; once a transform is
        // baked into the geometry, re-express the gradient against the new box.
        if (isIdentity(transform)) return { kind: 'gradient', gradient: g.gradient };
        const inLogo = withMatrix(ownGradientToLogoSpace(geometry, g.gradient), transform);
        return { kind: 'gradient', gradient: ownGradientFromLogoSpace(baked, inLogo) };
      }
      const placed = withMatrix(g.gradient, elementSpace);
      if (opacity < 1) {
        // Box units relative to this shape keep it its own gradient.
        return { kind: 'gradient', gradient: ownGradientFromLogoSpace(baked, placed) };
      }
      return { kind: 'shared', gradientId: this.sharedGradientFor(el.attributes.get('id')!, elementSpace) };
    }
    const c = parseCssColor(fill === 'currentColor' ? 'black' : fill);
    if (fill === 'currentColor') this.warn('currentColor was read as black');
    if (!c) {
      this.warn(`Unreadable fill "${fill}" was read as black`);
      return { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity };
    }
    return { kind: 'solid', color: c.color, opacity: c.alpha * opacity };
  }

  /**
   * The shared gradient a turned shape's copy stands for (documentToSvg()
   * writes one per turned shape on a shared gradient), or null when the copy
   * isn't this shape's or no longer matches the original turned back by the
   * shape's rotation, as after an editor changed one of them.
   */
  private sharedCopied(el: XmlElement, copyOf: string, elementId: string | undefined, geometry: Geometry): string | null {
    if (elementId === undefined || this.lrAttr(el, 'owner') !== elementId) return null;
    const id = this.sharedKeys.get(`${copyOf}|${IDENTITY.join(',')}`);
    const original = id === undefined ? undefined : this.shared.find((s) => s.id === id);
    const copy = this.resolveGradient(el);
    if (!original || copy.kind !== 'gradient' || copy.units !== 'userSpaceOnUse') return null;
    return gradientsEqual(copy.gradient, gradientInShapeSpace(geometry, original.gradient)) ? original.id : null;
  }

  /** The shared gradient for an element placed under `transform`, created on first use. */
  private sharedGradientFor(id: string, transform: Matrix): string {
    const key = `${id}|${transform.join(',')}`;
    const existing = this.sharedKeys.get(key);
    if (existing) return existing;
    const resolved = this.resolveGradient(this.gradientsById.get(id)!);
    if (resolved.kind !== 'gradient') throw new SvgReadError(`Shared gradient "${id}" has fewer than 2 stops`);
    let newId = id;
    if (!isIdentity(transform) || this.usedIds.has(id)) {
      let n = 2;
      while (this.usedIds.has(`${id}-${n}`) || this.gradientsById.has(`${id}-${n}`)) n++;
      newId = `${id}-${n}`;
    }
    this.usedIds.add(newId);
    this.sharedKeys.set(key, newId);
    this.shared.push({ id: newId, gradient: withMatrix(resolved.gradient, transform) });
    return newId;
  }

  /** A gradient element with its href chain followed, as the model's types. */
  private resolveGradient(
    el: XmlElement,
  ):
    | { kind: 'none' }
    | { kind: 'solid'; color: Color; opacity: number }
    | { kind: 'gradient'; gradient: Gradient; units: 'objectBoundingBox' | 'userSpaceOnUse' } {
    const chain: XmlElement[] = [];
    for (let cur: XmlElement | undefined = el; cur && !chain.includes(cur); ) {
      chain.push(cur);
      const href: string | undefined = cur.attributes.get('href') ?? cur.attributes.get('xlink:href');
      cur = href?.startsWith('#') ? this.gradientsById.get(href.slice(1)) : undefined;
    }
    const attr = (name: string) => {
      for (const c of chain) {
        const v = c.attributes.get(name);
        if (v !== undefined) return v;
      }
      return undefined;
    };
    const stopsEl = chain.find((c) => c.children.some((ch) => ch.type === 'element' && localName(ch.name) === 'stop'));
    const stops: GradientStop[] = [];
    let last = -Infinity;
    for (const ch of stopsEl?.children ?? []) {
      if (ch.type !== 'element' || localName(ch.name) !== 'stop') continue;
      const s = this.styleOf(ch);
      const off = ch.attributes.get('offset') ?? '0';
      let offset = off.trim().endsWith('%') ? parseFloat(off) / 100 : Number(off);
      if (!Number.isFinite(offset)) offset = 0;
      // As SVG: clamp to 0-1, and an offset below the one before takes that one's value.
      if (offset < 0) offset = 0;
      if (offset > 1) offset = 1;
      if (offset < last) offset = last;
      last = offset;
      const c = parseCssColor(s.get('stop-color') ?? 'black') ?? { color: { r: 0, g: 0, b: 0 }, alpha: 1 };
      const op = s.has('stop-opacity') ? this.opacityValue(s.get('stop-opacity')!) : 1;
      stops.push({ offset, color: c.color, opacity: c.alpha === 1 ? op : c.alpha * op });
    }
    if (stops.length === 0) return { kind: 'none' };
    if (stops.length === 1) return { kind: 'solid', color: stops[0]!.color, opacity: stops[0]!.opacity };
    let kept = stops;
    if (stops.length > 3) {
      this.warn('A gradient with more than 3 stops was reduced to its first, middle and last stops');
      kept = [stops[0]!, stops[Math.floor(stops.length / 2)]!, stops[stops.length - 1]!];
    }
    const spread = attr('spreadMethod');
    if (spread && spread !== 'pad') this.warn(`Gradient spreadMethod "${spread}" was read as pad`);
    const units = attr('gradientUnits') === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox';
    const box = units === 'objectBoundingBox';
    const coord = (name: string, fallback: number, span: number) => {
      const v = attr(name);
      if (v === undefined) return fallback;
      const t = v.trim();
      if (t.endsWith('%')) return (parseFloat(t) / 100) * (box ? 1 : span);
      return this.length(t, fallback);
    };
    const diag = Math.hypot(this.width, this.height) / Math.SQRT2;
    const t = attr('gradientTransform');
    let transform: Matrix | undefined;
    if (t) {
      try {
        transform = parseTransform(t);
      } catch {
        this.warn(`Unreadable gradientTransform "${t}" was ignored`);
      }
    }
    let gradient: Gradient;
    if (localName(el.name) === 'linearGradient') {
      gradient = {
        kind: 'linear',
        x1: coord('x1', 0, this.width),
        y1: coord('y1', 0, this.height),
        x2: coord('x2', box ? 1 : this.width, this.width),
        y2: coord('y2', 0, this.height),
        stops: kept,
      };
    } else {
      const cx = coord('cx', box ? 0.5 : this.width / 2, this.width);
      const cy = coord('cy', box ? 0.5 : this.height / 2, this.height);
      const fx = attr('fx');
      const fy = attr('fy');
      if ((fx !== undefined && coord('fx', cx, this.width) !== cx) || (fy !== undefined && coord('fy', cy, this.height) !== cy)) {
        this.warn('A radial gradient focal point was moved to its centre');
      }
      if (attr('fr') !== undefined) this.warn('A radial gradient focal radius was ignored');
      gradient = { kind: 'radial', cx, cy, r: coord('r', box ? 0.5 : diag / 2, diag), stops: kept };
    }
    if (transform) gradient.transform = transform;
    return { kind: 'gradient', gradient, units };
  }

  private flat(el: XmlElement, paint: Paint): SolidPaint {
    const flat = this.lrAttr(el, 'flat');
    if (flat !== undefined) {
      const c = parseCssColor(flat);
      const op = this.lrAttr(el, 'flat-opacity');
      if (c) return { kind: 'solid', color: c.color, opacity: op !== undefined ? Number(op) : 1 };
      this.warn(`Unreadable flat colour "${flat}"`);
    }
    if (paint.kind === 'solid') return { ...paint };
    // No flat colour given: the average of the stop colours, opaque.
    const g = paint.kind === 'gradient' ? paint.gradient : this.shared.find((s) => s.id === paint.gradientId)!.gradient;
    const avg = (k: 'r' | 'g' | 'b') => Math.round(g.stops.reduce((sum, s) => sum + s.color[k], 0) / g.stops.length);
    return { kind: 'solid', color: { r: avg('r'), g: avg('g'), b: avg('b') }, opacity: 1 };
  }
}

/**
 * A symmetry from its attributes: `axis` (a mirror's) or `angle` (a turn's),
 * and `shapes`, its orbits separated by commas, the groups of an orbit by
 * bars, a group's labels by spaces. Null where any is missing or malformed.
 */
function readSymmetry(kind: 'mirror' | 'turn', attrs: Map<string, string>): SymmetryConstraint | null {
  const shapes = (attrs.get('shapes') ?? '').split(',').map((orbit) =>
    orbit.split('|').map((group) => group.trim().split(/\s+/).filter(Boolean).map(Number)),
  );
  if (shapes.some((orbit) => orbit.some((group) => !group.length || group.some((l) => !Number.isInteger(l))))) return null;
  if (kind === 'mirror') {
    const axis = attrs.get('axis');
    return axis === 'vertical' || axis === 'horizontal' ? { kind, axis, shapes } : null;
  }
  const angle = Number(attrs.get('angle'));
  return angle === 90 || angle === 180 ? { kind, angle, shapes } : null;
}

function gradientsEqual(a: Gradient, b: Gradient): boolean {
  const same = (x: number[], y: number[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  const coords = (g: Gradient) => (g.kind === 'linear' ? [g.x1, g.y1, g.x2, g.y2] : [g.cx, g.cy, g.r]);
  const stops = (g: Gradient) => g.stops.flatMap((s) => [s.offset, s.color.r, s.color.g, s.color.b, s.opacity]);
  return (
    a.kind === b.kind &&
    same(coords(a), coords(b)) &&
    same(stops(a), stops(b)) &&
    same(a.transform ?? IDENTITY, b.transform ?? IDENTITY)
  );
}

function withMatrix(g: Gradient, m: Matrix): Gradient {
  if (isIdentity(m)) return g;
  return { ...g, transform: g.transform ? multiply(m, g.transform) : m };
}
