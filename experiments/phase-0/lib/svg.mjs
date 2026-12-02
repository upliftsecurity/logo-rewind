// Just enough SVG handling for the experiment: read path data, count anchor
// points, list painted elements, and build a background-free ("cutout")
// version of a traced SVG.
import { parseHex, hex } from './image.mjs';
import { rgbToLab, deltaE2000 } from './color.mjs';

const TOKEN = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([\s,]+)/y;

/** Parse path data into absolute segments: { cmd: 'M'|'L'|'C'|'Q'|'A'|'Z', pts: [[x,y],...] }. */
export function parsePath(d) {
  const tokens = [];
  // Tokenize, splitting arc flags written without separators ("a5 5 0 01 10 0").
  TOKEN.lastIndex = 0;
  let m;
  while (TOKEN.lastIndex < d.length && (m = TOKEN.exec(d))) {
    if (m[1]) tokens.push(m[1]);
    else if (m[2] !== undefined) tokens.push(m[2]);
  }
  const segs = [];
  let i = 0, cmd = null, cx = 0, cy = 0, sx = 0, sy = 0, lastCtrl = null, lastCmd = null;
  const num = () => parseFloat(tokens[i++]);
  const flag = () => {
    const t = tokens[i];
    if (t.length > 1 && (t[0] === '0' || t[0] === '1') && /^[01]/.test(t)) {
      tokens[i] = t.slice(1);
      return t[0] === '1';
    }
    i++;
    return t === '1';
  };
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (cmd === null) throw new Error('path data must start with a command');
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    switch (C) {
      case 'M': {
        cx = ox + num(); cy = oy + num(); sx = cx; sy = cy;
        segs.push({ cmd: 'M', pts: [[cx, cy]] });
        cmd = rel ? 'l' : 'L';
        lastCtrl = null;
        break;
      }
      case 'L': cx = ox + num(); cy = oy + num(); segs.push({ cmd: 'L', pts: [[cx, cy]] }); lastCtrl = null; break;
      case 'H': cx = ox + num(); segs.push({ cmd: 'L', pts: [[cx, cy]] }); lastCtrl = null; break;
      case 'V': cy = oy + num(); segs.push({ cmd: 'L', pts: [[cx, cy]] }); lastCtrl = null; break;
      case 'C': {
        const p1 = [ox + num(), oy + num()], p2 = [ox + num(), oy + num()];
        cx = ox + num(); cy = oy + num();
        segs.push({ cmd: 'C', pts: [p1, p2, [cx, cy]] }); lastCtrl = p2; break;
      }
      case 'S': {
        const p1 = lastCtrl && /[CS]/.test(lastCmd) ? [2 * cx - lastCtrl[0], 2 * cy - lastCtrl[1]] : [cx, cy];
        const p2 = [ox + num(), oy + num()];
        cx = ox + num(); cy = oy + num();
        segs.push({ cmd: 'C', pts: [p1, p2, [cx, cy]] }); lastCtrl = p2; break;
      }
      case 'Q': {
        const p1 = [ox + num(), oy + num()];
        cx = ox + num(); cy = oy + num();
        segs.push({ cmd: 'Q', pts: [p1, [cx, cy]] }); lastCtrl = p1; break;
      }
      case 'T': {
        const p1 = lastCtrl && /[QT]/.test(lastCmd) ? [2 * cx - lastCtrl[0], 2 * cy - lastCtrl[1]] : [cx, cy];
        cx = ox + num(); cy = oy + num();
        segs.push({ cmd: 'Q', pts: [p1, [cx, cy]] }); lastCtrl = p1; break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num();
        const large = flag(), sweep = flag();
        cx = ox + num(); cy = oy + num();
        segs.push({ cmd: 'A', pts: [[cx, cy]], arc: { rx, ry, rot, large, sweep } }); lastCtrl = null; break;
      }
      case 'Z': segs.push({ cmd: 'Z', pts: [] }); cx = sx; cy = sy; lastCtrl = null; break;
      default: throw new Error(`unknown path command ${cmd}`);
    }
    lastCmd = C === 'S' ? 'S' : C === 'T' ? 'T' : C;
  }
  return segs;
}

/**
 * Anchor points of path data: one per segment end point, counting a closed
 * subpath's start once when the last segment returns to it.
 */
export function countPathPoints(d) {
  const segs = parsePath(d);
  let points = 0, curves = 0, lines = 0, subpaths = 0;
  let start = null, last = null, sinceStart = 0;
  for (const s of segs) {
    if (s.cmd === 'M') { points++; subpaths++; start = s.pts[0]; last = start; sinceStart = 0; continue; }
    if (s.cmd === 'Z') {
      if (sinceStart > 0 && last && start && Math.hypot(last[0] - start[0], last[1] - start[1]) < 1e-6) points--;
      last = start; sinceStart = 0;
      continue;
    }
    points++; sinceStart++;
    if (s.cmd === 'L') lines++; else curves++;
    last = s.pts[s.pts.length - 1];
  }
  return { points, curves, lines, subpaths };
}

const ATTR = (name) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`);
export function attr(tag, name) {
  const m = tag.match(ATTR(name));
  return m ? m[1] : null;
}

/** Elements that draw geometry, in document order, with their tag text. */
export function shapeElements(svg) {
  const out = [];
  const re = /<(path|polygon|polyline|circle|ellipse|rect|line)\b[^>]*>/g;
  let m;
  while ((m = re.exec(svg))) out.push({ name: m[1], tag: m[0], index: m.index });
  return out;
}

export function elementPoints(el) {
  switch (el.name) {
    case 'path': return countPathPoints(attr(el.tag, 'd') || '');
    case 'polygon': case 'polyline': {
      const n = ((attr(el.tag, 'points') || '').trim().split(/[\s,]+/).filter(Boolean).length) >> 1;
      return { points: n, curves: 0, lines: n, subpaths: 1 };
    }
    case 'circle': case 'ellipse': return { points: 4, curves: 4, lines: 0, subpaths: 1 };
    case 'rect': {
      const rounded = Number(attr(el.tag, 'rx') || attr(el.tag, 'ry') || 0) > 0;
      return rounded ? { points: 8, curves: 4, lines: 4, subpaths: 1 } : { points: 4, curves: 0, lines: 4, subpaths: 1 };
    }
    case 'line': return { points: 2, curves: 0, lines: 1, subpaths: 1 };
    default: return { points: 0, curves: 0, lines: 0, subpaths: 0 };
  }
}

/** Parse a paint value to [r,g,b] or null (none, url(), currentColor). */
export function parsePaint(v) {
  if (!v) return null;
  v = v.trim();
  if (v.startsWith('#')) return parseHex(v);
  const m = v.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  return null;
}

export function paintOf(el) {
  const style = attr(el.tag, 'style') || '';
  const sm = style.match(/fill\s*:\s*([^;]+)/);
  return sm ? sm[1].trim() : attr(el.tag, 'fill');
}

export function isBackgroundColour(rgb, bgHex, threshold = 5) {
  if (!rgb) return false;
  return deltaE2000(...rgbToLab(...rgb), ...rgbToLab(...parseHex(bgHex))) < threshold;
}

/** Point counts for a whole SVG: everything, and everything except background-coloured shapes. */
export function svgPointStats(svg, bgHex) {
  let all = 0, logo = 0, curves = 0, lines = 0, elements = 0, logoElements = 0, subpaths = 0;
  for (const el of shapeElements(svg)) {
    const s = elementPoints(el);
    all += s.points; curves += s.curves; lines += s.lines; elements++; subpaths += s.subpaths;
    const id = attr(el.tag, 'id');
    const bgLike = id === 'background' || isBackgroundColour(parsePaint(paintOf(el)), bgHex);
    if (!bgLike) { logo += s.points; logoElements++; }
  }
  return { points: all, logoPoints: logo, curves, lines, elements, logoElements, subpaths };
}

/** The root <svg> tag and everything inside it. */
export function splitRoot(svg) {
  const start = svg.search(/<svg\b/);
  const end = svg.indexOf('>', start);
  const close = svg.lastIndexOf('</svg>');
  return { root: svg.slice(start, end + 1), inner: svg.slice(end + 1, close) };
}

/** Make sure the root has width, height and a viewBox in pixel units, so it scales. */
export function normaliseRoot(svg, w, h) {
  const { inner } = splitRoot(svg);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>\n`;
}

/**
 * A background-free version of a traced SVG: the drawing is shown through a
 * luminance mask in which background-coloured shapes are black and all
 * others white, so background-coloured holes painted on top (as stacked
 * tracers do) become transparent.
 */
export function cutoutTraced(svg, w, h, bgHex) {
  const { inner } = splitRoot(svg);
  const recolour = (s) => s.replace(/\s(fill|stroke)\s*=\s*"([^"]*)"/g, (all, which, v) => {
    if (/^\s*url\(/.test(v)) return ` ${which}="#ffffff"`; // gradient paint is logo, never background
    const rgb = parsePaint(v);
    if (!rgb) return all;
    return ` ${which}="${isBackgroundColour(rgb, bgHex) ? '#000000' : '#ffffff'}"`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><mask id="lr-cutout" maskUnits="userSpaceOnUse" x="0" y="0" width="${w}" height="${h}">` +
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#000000"/>${recolour(inner)}</mask></defs>` +
    `<g mask="url(#lr-cutout)">${inner}</g></svg>\n`;
}

/** Background-free version of a drawing that marks its background as id="background". */
export function cutoutById(svg) {
  return svg.replace(/<rect\b[^>]*\sid\s*=\s*"background"[^>]*\/>/, '');
}

export { hex };

/** Spans of the document inside elements that never paint directly. */
function hiddenSpans(svg) {
  const spans = [];
  for (const tag of ['defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern']) {
    const re = new RegExp(`<${tag}\\b[^>]*?(/>|>[\\s\\S]*?</${tag}>)`, 'g');
    let m;
    while ((m = re.exec(svg))) spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

/** True when a paint is see-through: opacity below 1, or a gradient with a stop below full opacity. */
function translucent(svg, el) {
  for (const a of ['opacity', 'fill-opacity']) {
    const v = attr(el.tag, a);
    if (v !== null && Number(v) < 1) return true;
  }
  const style = attr(el.tag, 'style') || '';
  if (/(^|;)\s*(fill-)?opacity\s*:\s*0?\.\d/.test(style)) return true;
  const fill = paintOf(el) || '';
  const ref = fill.match(/url\(#([^)]+)\)/);
  if (ref) {
    const g = svg.match(new RegExp(`<(linearGradient|radialGradient)\\b[^>]*id="${ref[1]}"[\\s\\S]*?</\\1>`));
    if (g && /stop-opacity\s*[=:]\s*"?\s*0?\.\d|stop-opacity\s*[=:]\s*"?\s*0\b/.test(g[0])) return true;
  }
  return false;
}

/**
 * An "ID render" version of an SVG: every visible, opaque shape element is
 * filled with a unique flat colour (its index + 1, as 24-bit RGB), and
 * see-through elements (glows and other overlays) are hidden. Rendered
 * without anti-aliasing, each pixel then names the topmost shape drawn there.
 * Returns { svg, elements } where elements[k] describes colour k + 1.
 */
export function idRenderSvg(svg) {
  const spans = hiddenSpans(svg);
  const inHidden = (i) => spans.some(([a, b]) => i >= a && i < b);
  const elements = [];
  let out = '', last = 0;
  for (const el of shapeElements(svg)) {
    if (inHidden(el.index)) continue;
    const id = attr(el.tag, 'id');
    let tag = el.tag
      .replace(/\s(fill|stroke|opacity|fill-opacity|stroke-opacity|style|filter)\s*=\s*"[^"]*"/g, '');
    const stroke = attr(el.tag, 'stroke');
    const strokeWidth = attr(el.tag, 'stroke-width');
    const hasStroke = stroke && stroke !== 'none' && Number(strokeWidth ?? 1) > 0;
    if (translucent(svg, el) || paintOf(el) === 'none') {
      tag = tag.replace(/(\/?>)$/, ' fill="none" stroke="none"$1');
    } else {
      const k = elements.length + 1;
      const c = '#' + k.toString(16).padStart(6, '0');
      elements.push({ id, name: el.name, paint: paintOf(el) });
      tag = tag.replace(/(\/?>)$/, ` fill="${c}"${hasStroke ? ` stroke="${c}"` : ' stroke="none"'}$1`);
    }
    out += svg.slice(last, el.index) + tag;
    last = el.index + el.tag.length;
  }
  out += svg.slice(last);
  // Groups may carry opacity too; make them opaque so ID colours stay exact.
  out = out.replace(/<g\b[^>]*>/g, (g) => g.replace(/\s(opacity|fill-opacity|style)\s*=\s*"[^"]*"/g, ''));
  return { svg: out, elements };
}

function parseTransform(t) {
  let m = [1, 0, 0, 1, 0, 0];
  if (!t) return m;
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  let x;
  while ((x = re.exec(t))) {
    const v = x[2].trim().split(/[\s,]+/).map(Number);
    let n;
    if (x[1] === 'matrix') n = v;
    else if (x[1] === 'translate') n = [1, 0, 0, 1, v[0], v[1] || 0];
    else if (x[1] === 'scale') n = [v[0], 0, 0, v[1] ?? v[0], 0, 0];
    else {
      const a = (v[0] * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      n = [c, s, -s, c, 0, 0];
      if (v.length === 3) n = mul(mul([1, 0, 0, 1, v[1], v[2]], n), [1, 0, 0, 1, -v[1], -v[2]]);
    }
    m = mul(m, n);
  }
  return m;
}

function mul(a, b) {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Absolute anchor points of every visible, non-background shape element,
 * with group and element transforms applied: [{ x, y, element }].
 */
export function anchorPoints(svg, bgHex) {
  const re = /<(\/?)(g|path|polygon|polyline|circle|ellipse|rect|line|defs|clipPath|mask|linearGradient|radialGradient|pattern)\b[^>]*?(\/?)>/g;
  const stack = [[1, 0, 0, 1, 0, 0]];
  let hidden = 0, element = 0;
  const out = [];
  let m;
  while ((m = re.exec(svg))) {
    const [tag, close, name, selfClose] = m;
    if (['defs', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern'].includes(name)) {
      if (close) hidden--; else if (!selfClose) hidden++;
      continue;
    }
    if (name === 'g') {
      if (close) stack.pop();
      else if (!selfClose) stack.push(mul(stack[stack.length - 1], parseTransform(attr(tag, 'transform'))));
      continue;
    }
    if (close || hidden) continue;
    element++;
    const el = { name, tag };
    if (attr(tag, 'id') === 'background' || isBackgroundColour(parsePaint(paintOf(el)), bgHex)) continue;
    const M = mul(stack[stack.length - 1], parseTransform(attr(tag, 'transform')));
    const pts = [];
    const n = (a) => Number(attr(tag, a) || 0);
    if (name === 'path') {
      let start = null, last = null;
      for (const s of parsePath(attr(tag, 'd') || '')) {
        if (s.cmd === 'M') { start = s.pts[0]; last = start; pts.push(start); continue; }
        if (s.cmd === 'Z') {
          if (last && start && Math.hypot(last[0] - start[0], last[1] - start[1]) < 1e-6) pts.pop();
          last = start; continue;
        }
        last = s.pts[s.pts.length - 1];
        pts.push(last);
      }
    } else if (name === 'polygon' || name === 'polyline') {
      const v = (attr(tag, 'points') || '').trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
    } else if (name === 'circle' || name === 'ellipse') {
      const cx = n('cx'), cy = n('cy'), rx = name === 'circle' ? n('r') : n('rx'), ry = name === 'circle' ? n('r') : n('ry');
      pts.push([cx + rx, cy], [cx, cy + ry], [cx - rx, cy], [cx, cy - ry]);
    } else if (name === 'rect') {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      pts.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
    } else if (name === 'line') {
      pts.push([n('x1'), n('y1')], [n('x2'), n('y2')]);
    }
    for (const q of pts) { const [x, y] = apply(M, q); out.push({ x, y, element }); }
  }
  return out;
}
