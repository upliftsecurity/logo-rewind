// The scorecard: each logo's numbers against each target in #1, as Markdown.
// Numbers and words only; nothing drawn from the logos (#11).
import { POINT_TARGET, TARGETS } from '@logo-rewind/engine';
import type { NotedCircleScore, Score } from './score.ts';

export interface Scored {
  id: string;
  score: Score;
}

const pct = (v: number, places = 1) => `${(100 * v).toFixed(places)}%`;
const mark = (ok: boolean) => (ok ? 'met' : '**not met**');

/** One line per logo: each target's verdict and its deciding numbers. */
export function summaryTable(rows: readonly Scored[]): string {
  const head =
    '| Logo | Points | Real geometry | Shapes | Edges | False edges | Colour |\n' +
    '|------|--------|---------------|--------|-------|-------------|--------|';
  const lines = rows.map(({ id, score: s }) => {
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
    return `| ${id} | ${cells.join(' | ')} |`;
  });
  return [head, ...lines].join('\n');
}

/** A frame position as the image's own pixel, "(x, y)". */
function at(s: Score, x: number, y: number): string {
  return `(${(x * s.toImage.scale + s.toImage.x).toFixed(0)}, ${(y * s.toImage.scale + s.toImage.y).toFixed(0)})`;
}

/** How a noted circle fared, in words; `offers`: whether the result was scored with v1's offers (Score.offers). */
function notedWords(c: NotedCircleScore, offers: boolean): string {
  // A circle found there that a nearer noted circle stands for.
  const one = c.nearerTo?.length === 1;
  const others = c.nearerTo ? `, but for ${c.nearerTo.map((id) => `${id}'s`).join(' and ')} ${one ? 'circle, which lies nearer that one' : 'circles, which lie nearer those'}` : '';
  const none = `no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs${others}`;
  if (c.status === 'not-found') return `**not found**: ${none}${offers ? ', and v1 offers no exact circle for it' : ''}`;
  if (c.status === 'offered') return `offered as one exact circle: ${none}, and v1 offers to make its edge one, which lies within ${c.suggestion!.off.toFixed(1)} px of it (suggestion ${c.suggestion!.id})`;
  return `found on the ${c.status === 'found-on-map' ? 'separation' : 'original only'}${c.arcs ? `, cut into ${c.arcs} arcs` : ''}, ${c.pass ? 'drawn with arcs' : '**not drawn with arcs**'}`;
}

/** One logo's numbers in full: every shape, every failing run and circle, separation against the notes. Positions are the image's own pixels; lengths and widths are frame px. */
export function detail({ id, score: s }: Scored): string {
  const r = s.report;
  const o = r.overlay;
  const out: string[] = [`### ${id}`, ''];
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
