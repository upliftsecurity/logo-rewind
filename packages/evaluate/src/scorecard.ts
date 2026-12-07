// The scorecard: each logo's numbers against each target in #1, as Markdown.
// Numbers and words only; nothing drawn from the logos (#11).
import { POINT_TARGET, TARGETS } from '@logo-rewind/engine';
import type { NotedCircleScore, Score } from './score.ts';
import { WATERMARK, type WatermarkEffect } from './watermark.ts';

export interface Scored {
  id: string;
  /** Which tool made the result: "v1", or another's name. */
  tool: string;
  score: Score;
  /** A test watermark on the result: every target is reported as spoiled by it, with why. */
  watermark?: WatermarkEffect;
}

const pct = (v: number, places = 1) => `${(100 * v).toFixed(places)}%`;
const mark = (ok: boolean) => (ok ? 'met' : '**not met**');
const SPOILED = 'spoiled by the test watermark';
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Each target's deciding numbers on a watermarked result, with why the watermark spoils them. */
function spoiled(s: Score, w: WatermarkEffect): Record<'points' | 'realGeometry' | 'shapes' | 'edges' | 'falseEdges' | 'colour', string> {
  const r = s.report;
  const o = r.overlay;
  const judged = o.shapes.filter((x) => x.iouJudged);
  const worstIou = judged.length ? Math.min(...judged.map((x) => x.iou)) : null;
  const coloured = o.shapes.filter((x) => x.colorJudged);
  const worstMean = Math.max(0, ...coloured.map((x) => x.color?.mean ?? Infinity));
  /** How many runs (or circles) the letters cross, and of those clear of them, how many are drawn right. */
  const crossing = (xs: readonly { crossed: boolean; drawn: boolean }[], what: string, drawn: string) => {
    const c = xs.filter((x) => !x.crossed);
    return `${xs.length - c.length} of ${count(xs.length, what)} crossed; ` + (c.length ? `of the ${c.length} clear of it, ${c.filter((x) => x.drawn).length} ${drawn}` : 'none clear of it');
  };
  return {
    points: `${r.points.total} of ${r.points.baseline} (${pct(r.points.share ?? NaN, 0)}); its letters draw ${w.letterPoints} of them, and the rest include the notches they cut into the logo's shapes`,
    realGeometry: [crossing(w.runs, 'run', 'drawn as one segment'), ...(w.circles.length ? [crossing(w.circles, 'circle', 'drawn with arcs')] : [])].join('; '),
    shapes: `its letters cut holes in the logo's shapes (lowest IoU ${worstIou === null ? 'n/a' : worstIou.toFixed(3)}) and add ${count(o.unmatchedElements.length, 'shape')} the original lacks`,
    edges: `${pct(o.edges.within2Share)} within 2 px, ${pct(o.edges.within4Share)} within 4 px; where a letter crosses the logo's outline, the letter's edge stands in for it`,
    falseEdges: `${pct(o.falseEdges.share)}, its letters' outlines`,
    colour: `its letters' grey sits on the logo's paint (worst mean ${worstMean.toFixed(1)})`,
  };
}

/** One line per logo: each target's verdict and its deciding numbers. */
export function summaryTable(rows: readonly Scored[]): string {
  const head =
    '| Logo | Tool | Points | Real geometry | Shapes | Edges | False edges | Colour |\n' +
    '|------|------|--------|---------------|--------|-------|-------------|--------|';
  const lines = rows.map(({ id, tool, score: s, watermark }) => {
    if (watermark) {
      const w = spoiled(s, watermark);
      return `| ${id} | ${tool} | ${[w.points, w.realGeometry, w.shapes, w.edges, w.falseEdges, w.colour].map((x) => `${SPOILED}: ${x}`).join(' | ')} |`;
    }
    const r = s.report;
    const o = r.overlay;
    const runsFailing = r.realGeometry.straightRuns.filter((x) => !x.pass).length;
    const circlesFailing = r.realGeometry.circles.filter((x) => !x.pass).length;
    const notedDrawn = s.notedCircles.filter((c) => c.status !== 'offered' && c.pass === true).length;
    const notedOffered = s.notedCircles.filter((c) => c.status === 'offered').length;
    const judged = o.shapes.filter((x) => x.iouJudged);
    const worstIou = judged.length ? Math.min(...judged.map((x) => x.iou)) : null;
    const coloured = o.shapes.filter((x) => x.colorJudged);
    const worstMean = Math.max(0, ...coloured.map((x) => x.color?.mean ?? Infinity));
    const worstP95 = Math.max(0, ...coloured.map((x) => x.color?.p95 ?? Infinity));
    const sepFails = s.separation.shapes.filter((x) => x.fails).length;
    const cells = [
      `${mark(s.verdicts.points)}: ${r.points.total} of ${r.points.baseline} (${pct(r.points.share ?? NaN, 0)})`,
      `${mark(s.verdicts.realGeometry)}: ${r.realGeometry.straightRuns.length - runsFailing} of ${r.realGeometry.straightRuns.length} runs, ${r.realGeometry.circles.length - circlesFailing} of ${r.realGeometry.circles.length} circles; ${s.features.unfound ? `of ${s.features.unfound} found only on the original, ${s.features.unfound - s.features.missed} drawn right` : 'none found only on the original'}; ${s.notedCircles.length ? `${notedDrawn} of ${s.notedCircles.length} noted circles found and drawn with arcs${notedOffered ? `, ${notedOffered} offered as one exact circle` : ''}` : 'no noted circles'}`,
      `${mark(s.verdicts.shapes)}: ${judged.length} judged, lowest IoU ${worstIou === null ? 'n/a' : worstIou.toFixed(3)}; ${sepFails} joined or dropped over the bar`,
      `${mark(s.verdicts.edges)}: ${pct(o.edges.within2Share)} within 2 px, ${pct(o.edges.within4Share)} within 4 px`,
      `${mark(s.verdicts.falseEdges)}: ${pct(o.falseEdges.share)}`,
      `${mark(s.verdicts.colour)}: ${coloured.length} judged, worst mean ${worstMean.toFixed(1)}, worst 95% ${worstP95.toFixed(1)}`,
    ];
    return `| ${id} | ${tool} | ${cells.join(' | ')} |`;
  });
  return [head, ...lines].join('\n');
}

/** A frame position as the image's own pixel, "(x, y)". */
function at(s: Score, x: number, y: number): string {
  return `(${(x * s.toImage.scale + s.toImage.x).toFixed(0)}, ${(y * s.toImage.scale + s.toImage.y).toFixed(0)})`;
}

/** How a noted circle fared, in words; `offers`: whether the result was scored with v1's offers (Score.offers). */
function notedWords(c: NotedCircleScore, offers: boolean): string {
  const none = 'no outline there lies within 2 px of a circle, whole or as a round part';
  if (c.status === 'not-found') return `**not found**: ${none}${offers ? ', and v1 offers no exact circle for it' : ''}`;
  if (c.status === 'offered') return `offered as one exact circle: ${none}, and v1 offers to make its edge one, which lies within ${c.suggestion!.off.toFixed(1)} px of it (suggestion ${c.suggestion!.id})`;
  return `found on the ${c.status === 'found-on-map' ? 'separation' : 'original only'}, ${c.pass ? 'drawn with arcs' : '**not drawn with arcs**'}`;
}

/** One logo's numbers in full: every shape, every failing run and circle, separation against the notes. Positions are the image's own pixels; lengths and widths are frame px. */
export function detail({ id, tool, score: s, watermark }: Scored): string {
  if (watermark) return watermarkDetail(id, tool, s, watermark);
  const r = s.report;
  const o = r.overlay;
  const out: string[] = [`### ${id} (${tool})`, ''];
  if (s.labelSize.enlarged > 1) {
    out.push(
      `- **Measured on an enlarged map**: v1's separation made its shape-label map ${s.labelSize.across} px across the logo, under the 1,000 the measuring tools need. It was measured enlarged ${s.labelSize.enlarged} times, pixel for pixel, so its outlines stay where they were but are placed only to ${(1024 / s.labelSize.across).toFixed(2)} frame px.`,
    );
  }
  out.push(
    `- **Points**: ${r.points.total}, against a plain trace's ${r.points.baseline}: ${pct(r.points.share ?? NaN)} (target at most ${pct(POINT_TARGET.MAX_SHARE, 0)}).`,
  );
  const runs = r.realGeometry.straightRuns;
  const failing = runs.filter((x) => !x.pass);
  out.push(
    `- **Straight runs** on the separation: ${runs.length}, ${failing.length} not drawn as one segment` +
      (failing.length ? `: ${failing.map((x) => `${x.length.toFixed(0)} px from ${at(s, x.from.x, x.from.y)} to ${at(s, x.to.x, x.to.y)}, ${x.anchorsInside} anchor${x.anchorsInside === 1 ? '' : 's'} inside, ${pct(x.coverage, 0)} drawn by one segment`).join('; ')}.` : '.'),
  );
  const circles = r.realGeometry.circles;
  out.push(
    `- **Circles** on the separation: ${circles.length}, ${circles.filter((x) => !x.pass).length} not drawn with arcs` +
      (circles.length ? ` (${circles.map((c) => `r ${c.r.toFixed(0)} px: ${c.pass ? 'arcs' : `drawn by ${c.drawnBy.join(', ') || 'nothing'}`}`).join('; ')}).` : '.'),
  );
  const unfound = [...s.features.runs.filter((x) => !x.found).map((x) => `a ${x.length.toFixed(0)} px run from ${at(s, x.from.x, x.from.y)} to ${at(s, x.to.x, x.to.y)}, ${x.drawn ? 'drawn as one segment' : '**not drawn as one segment**'}`), ...s.features.circles.filter((x) => !x.found).map((x) => `a circle of r ${x.r.toFixed(0)} px at ${at(s, x.cx, x.cy)}, ${x.drawn ? 'drawn with arcs' : '**not drawn with arcs**'}`)];
  out.push(
    `- **Along the original's edges**: ${s.features.runs.length} runs and ${s.features.circles.length} circles; ${s.features.unfound} not found on the separation` + (unfound.length ? `: ${unfound.join('; ')}.` : '.'),
  );
  if (s.notedCircles.length) {
    out.push(
      `- **Circles the notes list**: ${s.notedCircles
        .map((c) => `${c.id} ${notedWords(c, s.offers)}`)
        .join('; ')}.`,
    );
  }
  out.push(
    `- **Edges**: ${pct(o.edges.within2Share, 2)} within 2 px, ${pct(o.edges.within4Share, 2)} within 4 px (targets ${pct(TARGETS.EDGE_NEAR_SHARE, 0)} and ${pct(TARGETS.EDGE_FAR_SHARE)}); 99% within ${o.edges.p99.toFixed(2)} px; furthest ${o.edges.max.toFixed(1)} px; longest stretch beyond 4 px ${o.edges.longestFarStretch.toFixed(0)} px.`,
  );
  out.push(`- **False edges**: ${pct(o.falseEdges.share, 2)} of the original's edge length (target at most ${pct(TARGETS.FALSE_EDGE_SHARE, 0)}).`);
  if (o.unmatchedElements.length) out.push(`- **Shapes standing for no shape of the original**: ${o.unmatchedElements.length}.`);
  out.push('', '| Label | Area | Thickness | IoU | Colour mean | Colour 95% |', '|------:|-----:|----------:|----:|------------:|-----------:|');
  for (const x of o.shapes) {
    const iou = `${x.iou.toFixed(3)}${x.iouJudged ? (x.iouPass ? '' : ' **fails**') : ' (not judged)'}`;
    const colour = x.color ? [x.color.mean.toFixed(1), x.color.p95.toFixed(1)] : ['n/a', 'n/a'];
    const judged = x.colorJudged ? (x.colorPass ? '' : ' **fails**') : ' (not judged)';
    out.push(`| ${x.labelId} | ${pct(x.areaShare)} | ${x.thickness.toFixed(0)} px | ${iou} | ${colour[0]}${judged} | ${colour[1]} |`);
  }
  const c = s.colour;
  out.push(
    '',
    `**Colour** is judged on every label but those of shapes the notes call complex shading` +
      (c.leftOut.length ? `; left out: ${c.leftOut.map((x) => `label ${x.label}, as ${x.reason}`).join('; ')}` : '; none is left out') +
      (c.undetermined.length ? `. Judged though the notes leave their paint undetermined: label${c.undetermined.length === 1 ? '' : 's'} ${c.undetermined.join(', ')}` : '') +
      (c.unclaimed.length ? `. Judged though no noted shape lies in them: label${c.unclaimed.length === 1 ? '' : 's'} ${c.unclaimed.join(', ')}` : '') +
      '.',
  );
  out.push('', '**Separation against the notes**:', '');
  for (const x of s.separation.shapes) {
    const parts: string[] = [];
    if (x.backgroundColoured) parts.push("the background's colour, so counted as background");
    else {
      parts.push(`label${new Set(x.labels).size === 1 ? '' : 's'} ${[...new Set(x.labels)].join(', ')}`);
      if (x.joinedWith.length) parts.push(`joined with ${x.joinedWith.join(', ')}`);
      if (x.droppedPoints.length) parts.push(`${x.droppedPoints.length} point${x.droppedPoints.length === 1 ? '' : 's'} on background`);
      if (x.size) parts.push(`${pct(x.size.areaShare)} of the logo, ${x.size.thickness.toFixed(0)} px thick${x.size.bounded ? '' : ', size unknown'}${x.fails ? ': **fails the shape target**' : ''}`);
    }
    out.push(`- ${x.shape}: ${parts.join('; ')}.`);
  }
  if (s.separation.unclaimed.length) {
    out.push(`- Labels no noted shape lies in: ${s.separation.unclaimed.map((u) => `${u.label} (${pct(u.areaShare, 2)})`).join(', ')}.`);
  }
  return out.join('\n');
}

const hex = (c: { r: number; g: number; b: number }) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** A watermarked result: what the watermark is, each target's numbers with why it spoils them, and the runs and circles clear of it. */
function watermarkDetail(id: string, tool: string, s: Score, w: WatermarkEffect): string {
  const why = spoiled(s, w);
  const where = (x: { on: 'separation' | 'original' }) => (x.on === 'separation' ? 'on the separation' : "only along the original's edges");
  const clear = [
    ...w.runs.filter((x) => !x.crossed).map((x) => {
      const c = x.check;
      const how = c ? `: ${count(c.anchorsInside, 'anchor')} inside, ${pct(c.coverage, 0)} drawn by one segment, ${c.segmentKinds.length ? `drawn by ${c.segmentKinds.join(' and ')} segments` : 'no segment along it'}` : '';
      return `a ${x.length.toFixed(0)} px run from ${at(s, x.from.x, x.from.y)} to ${at(s, x.to.x, x.to.y)}, ${where(x)}, ${x.drawn ? 'drawn as one segment' : `**not drawn as one segment**${how}`}`;
    }),
    ...w.circles.filter((x) => !x.crossed).map((x) => `a circle of r ${x.r.toFixed(0)} px at ${at(s, x.cx, x.cy)}, ${where(x)}, ${x.drawn ? 'drawn with arcs' : '**not drawn with arcs**'}`),
  ];
  return [
    `### ${id} (${tool})`,
    '',
    `- **Test watermark**: ${count(w.letters, 'shape')} painted ${hex(w.color)}, its letters, across the whole image. Every target is ${SPOILED}, so none is scored; the numbers are given with why.`,
    `- **Points**: ${why.points}.`,
    `- **Real geometry**: ${why.realGeometry}. A run or circle is crossed when a letter comes within ${WATERMARK.CLEARANCE} px of it.` + (clear.length ? ` Clear of it: ${clear.join('; ')}.` : ''),
    `- **Shapes**: ${why.shapes}.`,
    `- **Edges**: ${why.edges}.`,
    `- **False edges**: ${why.falseEdges}.`,
    `- **Colour**: ${why.colour}.`,
  ].join('\n');
}
