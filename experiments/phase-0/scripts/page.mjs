// Build the comparison page, report/index.html, from results/metrics.json.
// The page is static and uses relative links, so it opens straight from disk.
import fs from 'node:fs';
import { INPUTS, RENDER, p } from '../config.mjs';
import { METHODS } from './measure.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (v) => (v === undefined || v === null ? '–' : `${(v * 100).toFixed(1)}%`);
const num = (v, d = 2) => (v === undefined || v === null ? '–' : Number(v).toFixed(d));
const ok = (pass) => (pass ? '<span class="pass">✓</span>' : '<span class="fail">✗</span>');

function metricsTable(id, data, T) {
  const head = `<tr><th>Method</th><th title="Anchor points in the logo's paths (background shapes left out)">Points</th><th title="Points as a share of VTracer on the shape-label image, the umbrella's baseline">vs baseline</th><th>Paths</th><th>Size</th>
  <th title="Share of the original's hard-edge length within ${T.EDGE_NEAR} px of an edge in the result (target ${pct(T.EDGE_NEAR_SHARE)})">Edges ≤${T.EDGE_NEAR} px</th>
  <th title="Share within ${T.EDGE_MAX} px">≤${T.EDGE_MAX} px</th><th title="99th percentile and maximum distance, px (target: max ≤ ${T.EDGE_MAX})">Edge p99 / max</th>
  <th title="Longest connected stretch of the original's edge further than ${T.EDGE_MAX} px from the result (px), and how many such stretches">Longest miss</th>
  <th title="Edges in the result more than ${T.EDGE_MAX} px from any edge of the original (colour bands, noise), as a share of the original's edge length">Extra edges</th>
  <th title="Logo against background">Silhouette IoU</th>
  <th title="Shapes over ${pct(T.MIN_SHAPE_SHARE)} of the logo with a hard outline, at IoU ≥ ${T.IOU}">Shapes IoU ≥ ${T.IOU}</th><th>Lowest IoU</th>
  <th title="Shapes whose inside matches within mean ΔE ${T.COLOUR_MEAN} and 95th percentile ${T.COLOUR_P95}; in brackets, measured inside both the original and the result outline">Colour within target</th><th title="Worst shape: mean / 95th percentile CIEDE2000">Worst ΔE mean / p95</th>
  <th title="Shapes drawn as part of one path with another shape">Merged shapes</th></tr>`;
  const rows = METHODS.filter((m) => data.methods[m.id]).map((m) => {
    const r = data.methods[m.id], s = r.summary;
    if (!s) return `<tr><td>${esc(m.label)}</td><td colspan="16" class="muted">the reference</td></tr>`;
    const nShapes = r.shapes.length;
    const vsBase = r.logoPoints !== undefined ? `${Math.round((r.logoPoints / data.baselinePoints) * 100)}%` : '–';
    return `<tr><td>${esc(m.label)}</td><td>${r.logoPoints ?? '–'}</td><td>${vsBase}</td><td>${r.logoElements ?? '–'}</td><td>${r.bytes ? (r.bytes / 1024).toFixed(0) + ' KB' : '–'}</td>
      <td>${pct(s.edgeNearShare)} ${ok(s.edgeNearShare >= T.EDGE_NEAR_SHARE)}</td><td>${pct(s.edgeWithin4Share)}</td><td>${num(s.edgeP99, 1)} / ${num(s.edgeMax, 1)} ${ok(s.edgeMax <= T.EDGE_MAX)}</td><td>${s.longestFarStretch} px (${s.farEdgeStretches})</td><td>${pct(s.extraEdgeShare)}</td>
      <td>${num(s.silhouetteIoU, 3)}</td><td>${s.shapesIoUPass} / ${s.shapesJudged} ${ok(s.shapesIoUPass === s.shapesJudged)}</td><td>${num(s.minIoU, 3)}</td>
      <td>${s.shapesColourPass} / ${nShapes} ${ok(s.shapesColourPass === nShapes)} (${s.shapesColourPassBoth})</td><td>${num(s.colourMeanWorst, 1)} / ${num(s.colourP95Worst, 1)}</td><td>${s.shapesMerged ?? '–'}</td></tr>`;
  });
  return `<table class="metrics"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table>`;
}

function shapeTable(id, data, T) {
  const methods = METHODS.filter((m) => data.methods[m.id]?.shapes);
  const head = `<tr><th rowspan="2">Shape</th><th rowspan="2">Area</th><th rowspan="2" title="Share of the outline on a hard edge; the rest fades into the background">Hard outline</th><th rowspan="2" title="Best paint for the separated shape, and how well it fits (mean / p95 ΔE)">Fitted paint</th>${methods.map((m) => `<th colspan="3">${esc(m.label)}</th>`).join('')}</tr>
  <tr>${methods.map(() => '<th>IoU</th><th>ΔE mean / p95</th><th title="Paths making up the shape; + other shapes sharing one of its paths">Paths</th>').join('')}</tr>`;
  const rows = data.shapes.map((s) => `<tr><td>#${s.id}</td><td>${pct(s.areaShare)}</td><td>${pct(s.hardBoundaryShare)}</td><td>${s.paint} (${num(s.paintMeanDeltaE, 1)} / ${num(s.paintP95DeltaE, 1)})</td>${methods.map((m) => {
    const r = data.methods[m.id].shapes.find((x) => x.id === s.id);
    const iouCls = !r.iouJudged ? 'muted' : r.iou >= T.IOU ? 'pass' : 'fail';
    const cCls = r.colourMean <= T.COLOUR_MEAN && r.colourP95 <= T.COLOUR_P95 ? 'pass' : 'fail';
    const merged = r.mergedWith && r.mergedWith.length ? ` + #${r.mergedWith.join(', #')}` : '';
    return `<td class="${iouCls}">${num(r.iou, 3)}</td><td class="${cCls}">${num(r.colourMean, 1)} / ${num(r.colourP95, 1)}</td><td>${r.pieces ?? '–'}${merged}</td>`;
  }).join('')}</tr>`);
  return `<details><summary>Per shape</summary><p class="note">IoU is judged only for shapes over ${pct(T.MIN_SHAPE_SHARE)} of the logo whose outline is mostly hard (grey otherwise). Shape numbers match the shape-label image.</p><div class="scroll"><table class="shapes"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div></details>`;
}

function overlays(id, data) {
  const cards = METHODS.filter((m) => data.methods[m.id] && m.id !== 'original').map((m) => {
    const r = data.methods[m.id];
    return `<figure class="card"><figcaption>${esc(m.label)}</figcaption>
      <div class="overlay"><img class="under" src="../fixtures/prepared/${id}.png" alt="original"><img class="over" src="../${r.file}" alt="${esc(m.label)}"></div>
      <img class="devmap" loading="lazy" src="assets/${id}/${m.id}.deviation.png" alt="edge distances for ${esc(m.label)}"></figure>`;
  });
  return `<div class="cards">${cards.join('')}</div>`;
}

function smallSizes(id, data) {
  const sizes = RENDER.SIZES.filter((s) => s < 512);
  const zoom = { 16: 6, 32: 3, 64: 2 };
  const head = `<tr><th>Method</th>${sizes.map((s) => `<th colspan="2">${s} px (actual)</th>`).join('')}${sizes.map((s) => `<th colspan="2">${s} px, enlarged ×${zoom[s]}</th>`).join('')}</tr>
    <tr><th></th>${sizes.map(() => '<th>light</th><th>dark</th>').join('')}${sizes.map(() => '<th>light</th><th>dark</th>').join('')}</tr>`;
  const rows = METHODS.filter((m) => data.methods[m.id]).map((m) => {
    const img = (s, bg, z = 1) => `<td class="${bg}"><img class="px" width="${s * z}" height="${s * z}" src="assets/${id}/${m.id}.s${s}.png" alt=""></td>`;
    return `<tr><td>${esc(m.label)}</td>${sizes.map((s) => img(s, 'light') + img(s, 'dark')).join('')}${sizes.map((s) => img(s, 'light', zoom[s]) + img(s, 'dark', zoom[s])).join('')}</tr>`;
  });
  const big = METHODS.filter((m) => data.methods[m.id]).map((m) => {
    const src = m.kind === 'raster' ? `assets/${id}/${m.id}.s512.png` : `assets/${id}/${m.id}.cutout.svg`;
    return `<figure class="big"><figcaption>${esc(m.label)}</figcaption><div class="pair"><div class="light"><img loading="lazy" width="512" height="512" src="${src}" alt=""></div><div class="dark"><img loading="lazy" width="512" height="512" src="${src}" alt=""></div></div></figure>`;
  });
  return `<div class="scroll"><table class="small"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div>
    <details><summary>512 px on light and dark</summary><div class="bigs">${big.join('')}</div></details>`;
}

export function buildPage(metrics) {
  const T = metrics.targets;
  const sections = INPUTS.filter((i) => metrics.inputs[i.id]).map((input) => {
    const id = input.id, data = metrics.inputs[id];
    return `<section id="${id}"><h2>${id}${input.thinStroke ? ' <span class="tag">thin-stroke input</span>' : ''}</h2>
      <div class="strip">
        <figure><img src="../fixtures/prepared/${id}.png" alt=""><figcaption>Original, cropped (${data.frame.width}×${data.frame.height}, background ${data.background})</figcaption></figure>
        <figure><img src="../fixtures/quantized/${id}.png" alt=""><figcaption>Quantized: the tracers' input</figcaption></figure>
        <figure><img src="../fixtures/separation/${id}.labels.png" alt=""><figcaption>Separated shapes (${data.shapes.length})</figcaption></figure>
        <figure><img src="../fixtures/separation/${id}.repaint.png" alt=""><figcaption>Each shape repainted with its fitted paint</figcaption></figure>
      </div>
      <h3>Measurements</h3>${metricsTable(id, data, T)}${shapeTable(id, data, T)}
      <h3>Overlay on the original</h3><p class="note">Top: the result over the original (use the switch at the top of the page). Bottom: the original's hard edges, green within ${T.EDGE_NEAR} px of a result edge, amber within ${T.EDGE_MAX} px, red further; magenta marks edges the result adds (colour bands, noise).</p>${overlays(id, data)}
      <h3>Small sizes, without the background</h3>${smallSizes(id, data)}
    </section>`;
  });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Logo Rewind phase 0: comparison</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body { font: 14px/1.45 system-ui, sans-serif; margin: 0 24px 48px; color: #1d1d1f; background: #fafafa; }
header { position: sticky; top: 0; background: #fafafaee; padding: 8px 0; z-index: 2; border-bottom: 1px solid #ddd; }
h1 { font-size: 20px; margin: 16px 0 4px; } h2 { margin-top: 40px; border-top: 2px solid #333; padding-top: 12px; } h3 { margin-top: 24px; }
.tag { font-size: 12px; background: #ffe7a3; padding: 2px 6px; border-radius: 4px; vertical-align: middle; }
.note, .muted { color: #666; } .pass { color: #0a7a33; } .fail { color: #c0221b; }
table { border-collapse: collapse; background: #fff; } th, td { border: 1px solid #ddd; padding: 3px 6px; text-align: right; white-space: nowrap; }
th { background: #f0f0f0; font-weight: 600; text-align: center; } td:first-child { text-align: left; }
td.muted { color: #999; } .scroll { overflow-x: auto; max-width: 100%; }
.strip { display: flex; gap: 12px; flex-wrap: wrap; } .strip figure { margin: 0; width: 260px; } .strip img { width: 260px; border: 1px solid #ccc; } figcaption { font-size: 12px; color: #444; }
.cards { display: flex; flex-wrap: wrap; gap: 16px; } .card { margin: 0; width: 400px; }
.overlay { position: relative; width: 400px; } .overlay img { width: 400px; display: block; } .overlay .over { position: absolute; inset: 0; }
body.side .overlay .over { display: none; } body.blend .overlay .over { opacity: .5; } body.diff .overlay .over { mix-blend-mode: difference; }
body.result .overlay .under { visibility: hidden; }
.devmap { width: 400px; margin-top: 4px; display: block; }
.light { background: #fff; } .dark { background: #111; }
table.small td { padding: 6px; text-align: center; vertical-align: middle; } img.px { image-rendering: pixelated; display: block; margin: auto; }
.bigs { display: flex; flex-direction: column; gap: 16px; } .big { margin: 0; } .pair { display: flex; gap: 8px; } .pair div { padding: 8px; }
</style></head>
<body class="result">
<header><strong>Logo Rewind phase 0</strong> ·
${INPUTS.filter((i) => metrics.inputs[i.id]).map((i) => `<a href="#${i.id}">${i.id}</a>`).join(' · ')} ·
Overlay: <label><input type="radio" name="mode" value="result" checked> result</label>
<label><input type="radio" name="mode" value="blend"> 50% blend</label>
<label><input type="radio" name="mode" value="diff"> difference</label>
<label><input type="radio" name="mode" value="side"> original</label></header>
<h1>Tracers vs. a Claude redraw on AI-generated logo concepts</h1>
<p>Every method starts from the same crop (the logo's longer side scaled to 1024 px). The tracers trace the quantized image; the Claude redraw looked at the cropped original. Measurements compare each result, drawn on the original's background, with the original at that size. Targets are the umbrella's: shape IoU ≥ ${T.IOU}; ${pct(T.EDGE_NEAR_SHARE)} of hard-edge length within ${T.EDGE_NEAR} px and none beyond ${T.EDGE_MAX} px; colour inside each shape mean ΔE ≤ ${T.COLOUR_MEAN} and 95th percentile ≤ ${T.COLOUR_P95}. See <a href="../FINDINGS.md">FINDINGS.md</a> for what it means, <a href="../results/summary.md">results/summary.md</a> for every table, and <a href="../README.md">README.md</a> for how it was made.</p>
${sections.join('\n')}
<script>
for (const r of document.querySelectorAll('input[name=mode]')) r.addEventListener('change', () => { document.body.className = r.value; });
</script>
</body></html>
`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const metrics = JSON.parse(fs.readFileSync(p('results/metrics.json'), 'utf8'));
  fs.mkdirSync(p('report'), { recursive: true });
  fs.writeFileSync(p('report/index.html'), buildPage(metrics));
  console.log('wrote report/index.html');
}
