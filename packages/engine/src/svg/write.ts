import type { AcceptedSuggestion, Geometry, Glow, Gradient, LabelPaint, LogoDocument, Paint, PieceRef, RasterLayer, SeparationWarning, Shape, SolidPaint } from '../model/types.ts';
import { colorToHex } from '../model/color.ts';
import { geometryTransform, rotationCenter } from '../model/geometry.ts';
import { glowsByTopShape } from '../model/glow.ts';
import { gradientInShapeSpace } from '../model/gradient.ts';
import { isIdentity } from '../model/matrix.ts';
import { assertValidDocument, ownGradientElementId } from '../model/validate.ts';
import { encodeGreyPng, encodePng, encodeLabelPng } from '../image/png.ts';
import { encodeBase64 } from './base64.ts';
import { formatNumber as n, formatPathData } from './path-data.ts';
import { formatMatrix } from './transform.ts';
import { element, writeXml, type XmlElement } from './xml.ts';
import { FORMAT_VERSION, LR_NAMESPACE, SVG_NAMESPACE } from './namespace.ts';

function gradientElement(
  id: string | undefined,
  g: Gradient,
  units: 'objectBoundingBox' | 'userSpaceOnUse',
  owner?: string,
  copyOf?: string,
): XmlElement {
  const stops = g.stops.map((s) =>
    element('stop', { offset: n(s.offset), 'stop-color': colorToHex(s.color), 'stop-opacity': n(s.opacity) }),
  );
  const common = {
    id,
    gradientUnits: units,
    gradientTransform: g.transform ? formatMatrix(g.transform) : undefined,
    'lr:owner': owner,
    'lr:shared': copyOf,
  };
  if (g.kind === 'linear') {
    return element('linearGradient', { ...common, x1: n(g.x1), y1: n(g.y1), x2: n(g.x2), y2: n(g.y2) }, stops);
  }
  return element('radialGradient', { ...common, cx: n(g.cx), cy: n(g.cy), r: n(g.r) }, stops);
}

function geometryAttributes(g: Geometry): { name: string; attrs: Record<string, string | undefined> } {
  const rotate = (rotation: number) => {
    if (Object.is(rotation, 0)) return undefined; // -0 is written, so it reads back as -0
    const c = rotationCenter(g);
    return `rotate(${n(rotation)} ${n(c.x)} ${n(c.y)})`;
  };
  switch (g.kind) {
    case 'path':
      return { name: 'path', attrs: { d: formatPathData(g.contours), 'fill-rule': g.fillRule } };
    case 'circle':
      return { name: 'circle', attrs: { cx: n(g.cx), cy: n(g.cy), r: n(g.r) } };
    case 'ellipse':
      return {
        name: 'ellipse',
        attrs: { cx: n(g.cx), cy: n(g.cy), rx: n(g.rx), ry: n(g.ry), transform: rotate(g.rotation) },
      };
    case 'rect':
      return {
        name: 'rect',
        attrs: { x: n(g.x), y: n(g.y), width: n(g.width), height: n(g.height), transform: rotate(g.rotation) },
      };
    case 'roundedRect':
      return {
        name: 'rect',
        attrs: {
          x: n(g.x),
          y: n(g.y),
          width: n(g.width),
          height: n(g.height),
          rx: n(g.rx),
          ry: n(g.ry),
          transform: rotate(g.rotation),
        },
      };
  }
}

function paintAttributes(shape: Shape, paint: Paint, copies: Map<string, string>): Record<string, string | undefined> {
  switch (paint.kind) {
    case 'solid':
      return { fill: colorToHex(paint.color), 'fill-opacity': paint.opacity === 1 ? undefined : n(paint.opacity) };
    case 'gradient':
      return { fill: `url(#${ownGradientElementId(shape.id)})` };
    case 'shared':
      return { fill: `url(#${copies.get(shape.id) ?? paint.gradientId})` };
  }
}

const isTurned = (shape: Shape) => !isIdentity(geometryTransform(shape.geometry));

/**
 * SVG places a userSpaceOnUse gradient in the coordinates of the element
 * using it, which a turned shape's rotate() turns. So each turned shape on a
 * shared gradient gets a copy turned back by its rotation (lr:shared names
 * the original), and the fade stays in logo coordinates. The copy's id is
 * <shape id>-paint, or the first <shape id>-paint-N no other id uses.
 */
function sharedCopyIds(doc: LogoDocument, shapes: Shape[]): Map<string, string> {
  const used = new Set<string>(doc.gradients.map((g) => g.id));
  for (const s of shapes) {
    used.add(s.id);
    if (s.paint.kind === 'gradient' || s.fitted) used.add(ownGradientElementId(s.id));
  }
  const copies = new Map<string, string>();
  for (const s of shapes) {
    if (s.paint.kind !== 'shared' || !isTurned(s)) continue;
    let id = ownGradientElementId(s.id);
    for (let k = 2; used.has(id); k++) id = `${ownGradientElementId(s.id)}-${k}`;
    used.add(id);
    copies.set(s.id, id);
  }
  return copies;
}

function flatAttributes(flat: SolidPaint): Record<string, string | undefined> {
  return { 'lr:flat': colorToHex(flat.color), 'lr:flat-opacity': flat.opacity === 1 ? undefined : n(flat.opacity) };
}

function layerElement(layer: RasterLayer): XmlElement {
  const b = layer.bounds;
  const base = { 'lr:id': layer.id, kind: layer.kind, x: n(b.x), y: n(b.y), width: n(b.width), height: n(b.height) };
  if (layer.kind === 'image') {
    const png = encodePng(layer.image);
    return element('lr:layer', {
      ...base,
      role: layer.role,
      'pixel-width': String(layer.image.width),
      'pixel-height': String(layer.image.height),
      href: `data:image/png;base64,${encodeBase64(png)}`,
    });
  }
  if (layer.kind === 'edges') {
    const png = encodeGreyPng(layer.width, layer.height, layer.data);
    return element('lr:layer', {
      ...base,
      'pixel-width': String(layer.width),
      'pixel-height': String(layer.height),
      href: `data:image/png;base64,${encodeBase64(png)}`,
    });
  }
  const png = encodeLabelPng(layer.width, layer.height, layer.data);
  return element(
    'lr:layer',
    {
      ...base,
      'pixel-width': String(layer.width),
      'pixel-height': String(layer.height),
      href: `data:image/png;base64,${encodeBase64(png)}`,
    },
    [
      ...(layer.paints ? [element('lr:paints', {}, layer.paints.map(labelPaintElement))] : []),
      ...(layer.warnings ? [element('lr:warnings', {}, layer.warnings.map(warningElement))] : []),
    ],
  );
}

/** One separation warning; its places as x y width height, four numbers each. */
function warningElement(w: SeparationWarning): XmlElement {
  const places = w.places.flatMap((b) => [b.x, b.y, b.width, b.height].map(n)).join(' ');
  switch (w.kind) {
    case 'shading-order':
      return element('lr:warning', { kind: w.kind, labels: w.labelIds.join(' '), places });
    case 'texture':
      return element('lr:warning', { kind: w.kind, share: n(w.share), places });
    case 'sparkles':
      return element('lr:warning', { kind: w.kind, count: String(w.count), places });
  }
}

/**
 * One label's paint. A gradient fit is a gradient element in logo
 * coordinates, inside the lr:paint element and without an id, so viewers and
 * readers never take it for one of the document's gradients.
 */
function labelPaintElement(p: LabelPaint): XmlElement {
  const solid = p.fit.kind === 'solid' ? p.fit : null;
  return element(
    'lr:paint',
    {
      label: String(p.labelId),
      kind: p.kind,
      flat: colorToHex(p.flat.color),
      'flat-opacity': p.flat.opacity === 1 ? undefined : n(p.flat.opacity),
      fit: solid ? colorToHex(solid.color) : undefined,
      'fit-opacity': solid && solid.opacity !== 1 ? n(solid.opacity) : undefined,
      'fit-mean': n(p.fitMean),
      'fit-p95': n(p.fitP95),
    },
    p.fit.kind === 'solid' ? [] : [gradientElement(undefined, p.fit, 'userSpaceOnUse')],
  );
}

/**
 * A glow: a group, `lr:glow` naming the shapes it lies over, holding its
 * outline once for each of its gradients, filled with it, in order.
 */
function glowElement(g: Glow): XmlElement {
  const { name, attrs } = geometryAttributes(g.geometry);
  return element(
    'g',
    { id: g.id, 'lr:glow': g.shapeIds.join(' ') },
    g.gradientIds.map((id) => element(name, { ...attrs, fill: `url(#${id})` })),
  );
}

/**
 * An accepted suggestion: its constraints, each naming its pieces as the two
 * labels either side and a point, four numbers a piece, pieces separated by
 * commas (an 'on' constraint's line or curve the same way, as `onto`); a
 * symmetry its axis or angle and its shapes, orbits separated by commas, the
 * groups of an orbit by bars and a group's labels by spaces; a centring its
 * axis, and the shapes it moves and the shapes it centres them on, labels
 * separated by spaces; a missing gap the shapes in front and behind; a
 * mirrored paint its lines and its shapes, separated by spaces, `glow` where
 * it is a glow's, and what they were painted with before, where it is kept:
 * an lr:was for each shape, its flat colour and its paint (a colour, or a
 * gradient element inside it, without an id), or the glow's gradient
 * elements, all in box units.
 */
function acceptedElement(a: AcceptedSuggestion): XmlElement {
  const pieces = (ps: readonly PieceRef[]) => ps.map((p) => `${p.labels[0]} ${p.labels[1]} ${n(p.at.x)} ${n(p.at.y)}`).join(', ');
  return element(
    'lr:suggestion',
    { 'lr:id': a.id, label: a.label },
    a.constraints.map((c) => {
      if (c.kind === 'mirror' || c.kind === 'turn') {
        return element('lr:constraint', {
          kind: c.kind,
          axis: c.kind === 'mirror' ? c.axis : undefined,
          angle: c.kind === 'turn' ? n(c.angle) : undefined,
          shapes: c.shapes.map((orbit) => orbit.map((group) => group.join(' ')).join(' | ')).join(', '),
        });
      }
      if (c.kind === 'centred') {
        return element('lr:constraint', { kind: c.kind, axis: c.axis, shapes: c.shapes.join(' '), onto: c.onto.join(' '), pieces: c.pieces?.length ? pieces(c.pieces) : undefined });
      }
      if (c.kind === 'missing-gap') return element('lr:constraint', { kind: c.kind, front: n(c.front), behind: n(c.behind), pieces: pieces(c.pieces) });
      if (c.kind === 'paint') {
        const was = c.was;
        const before = !was
          ? []
          : 'gradients' in was
            ? was.gradients.map((g) => gradientElement(undefined, g, 'objectBoundingBox'))
            : was.shapes.map((p) => {
                const solid = p.paint.kind === 'solid' ? p.paint : null;
                return element(
                  'lr:was',
                  {
                    flat: colorToHex(p.flat.color),
                    'flat-opacity': p.flat.opacity === 1 ? undefined : n(p.flat.opacity),
                    paint: solid ? colorToHex(solid.color) : undefined,
                    'paint-opacity': solid && solid.opacity !== 1 ? n(solid.opacity) : undefined,
                  },
                  p.paint.kind === 'gradient' ? [gradientElement(undefined, p.paint.gradient, 'objectBoundingBox')] : [],
                );
              });
        return element('lr:constraint', { kind: c.kind, axes: c.axes.join(' '), shapes: c.shapes.join(' '), glow: c.glow ? 'true' : undefined }, before);
      }
      return element('lr:constraint', {
        kind: c.kind,
        angle: c.kind === 'direction' ? n(c.angle) : undefined,
        pieces: pieces(c.pieces),
        onto: c.kind === 'on' ? pieces(c.onto) : undefined,
      });
    }),
  );
}

// Layer and region ids are written as lr:id, not id: a plain id attribute is
// an element ID to browsers even in metadata, and could capture a url(#...)
// meant for a gradient.

/**
 * Writes the whole document as SVG: a normal SVG that any viewer draws, plus
 * Logo Rewind's own data (flat colours, painting order, label IDs, regions,
 * raster layers) in the lr: namespace. svgToDocument() reads it back
 * exactly. Throws InvalidDocumentError for a document that breaks the
 * model's rules.
 */
export function documentToSvg(doc: LogoDocument): string {
  assertValidDocument(doc);
  const children: XmlElement[] = [];

  const meta: XmlElement[] = [];
  if (doc.layers.length) meta.push(element('lr:layers', {}, doc.layers.map(layerElement)));
  if (doc.regions.length) {
    meta.push(
      element(
        'lr:regions',
        {},
        doc.regions.map((r) =>
          element('lr:region', {
            'lr:id': r.id,
            flags: r.flags.join(' '),
            shapes: r.shapeIds.join(' '),
            labels: r.labelIds.join(' '),
            layers: r.layerIds?.join(' '),
          }),
        ),
      ),
    );
  }
  if (doc.accepted?.length) meta.push(element('lr:accepted', {}, doc.accepted.map(acceptedElement)));
  if (meta.length) children.push(element('metadata', {}, meta));

  const shapes = [...doc.shapes].sort((a, b) => a.order - b.order);
  const copies = sharedCopyIds(doc, shapes);
  const defs: XmlElement[] = doc.gradients.map((sg) => gradientElement(sg.id, sg.gradient, 'userSpaceOnUse'));
  for (const s of shapes) {
    // A fitted gradient sits where the shape's own gradient would, which its fill doesn't use.
    const own = s.paint.kind === 'gradient' ? s.paint.gradient : s.fitted;
    if (own) defs.push(gradientElement(ownGradientElementId(s.id), own, 'objectBoundingBox', s.id));
    const copy = copies.get(s.id);
    if (copy !== undefined && s.paint.kind === 'shared') {
      const { gradientId } = s.paint;
      const shared = doc.gradients.find((g) => g.id === gradientId)!.gradient;
      defs.push(gradientElement(copy, gradientInShapeSpace(s.geometry, shared), 'userSpaceOnUse', s.id, gradientId));
    }
  }
  if (defs.length) children.push(element('defs', {}, defs));

  const glowsAbove = glowsByTopShape(doc);
  for (const s of shapes) {
    const { name, attrs } = geometryAttributes(s.geometry);
    children.push(
      element(name, {
        id: s.id,
        ...attrs,
        ...paintAttributes(s, s.paint, copies),
        'lr:order': n(s.order),
        ...flatAttributes(s.flat),
        'lr:label': s.labelId === undefined ? undefined : String(s.labelId),
      }),
    );
    for (const g of glowsAbove.get(s.id) ?? []) children.push(glowElement(g));
  }

  const root = element(
    'svg',
    {
      xmlns: SVG_NAMESPACE,
      'xmlns:lr': LR_NAMESPACE,
      width: n(doc.width),
      height: n(doc.height),
      viewBox: `0 0 ${n(doc.width)} ${n(doc.height)}`,
      'lr:format': FORMAT_VERSION,
      'lr:version': doc.version,
      'lr:background': doc.background ? colorToHex(doc.background) : undefined,
    },
    children,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n${writeXml(root)}\n`;
}
