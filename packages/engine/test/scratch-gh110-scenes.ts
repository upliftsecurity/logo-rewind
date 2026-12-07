// Scratch probe for #110, not for merge: draws a made-up scene of yellow pieces and counts the yellow
// shapes main's join and the band-join prototype (scratch-join-dbg.ts) leave.
// Run from the repository root: node --no-osr-from-maglev packages/engine/test/scratch-gh110-scenes.ts <scene>
// with LR_J=j2 or LR_J=j3 (the joining model in scratch-jmodel.ts) or GH110_FLANK=surround, each with GH110_BAND=1 GH110_EDGE=1 (or GH110_FLANK=both, with GH110_FLANKAT=1 for one fixed
// distance); SHOWWHY=1 prints the band join's reasons.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const T = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const req = createRequire(import.meta.url);
const { createCanvas } = req('@napi-rs/canvas');
const { SEGMENT, cropToLogo } = await import(`${T}/src/index.ts`);
const { imageToLab } = await import(`${T}/src/measure/color-math.ts`);
const { HARD_EDGE, hardEdges } = await import(`${T}/src/measure/hard-edges.ts`);
const { gaussianBlur } = await import(`${T}/src/measure/raster-ops.ts`);
const { cleanUp } = await import(`${T}/src/separate/cleanup.ts`);
const { renumberByArea, segmentRegions } = await import(`${T}/src/separate/segment.ts`);
const mainJ = await import(`${T}/src/separate/join.ts`);
const protoJ = await import(`${T}/test/scratch-join-dbg.ts`);
(globalThis as any).__why = (t: string, a: number, b: number, r: string) => { if (t === 'band' && process.env.SHOWWHY) console.error(`WHY band ${a} ${b} ${r}`); };
const scene = process.argv[2]!;
const S = 1000;
const cv = createCanvas(S, S); const ctx = cv.getContext('2d');
ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
const Y = '#f2b705', N = '#1b2a4a';
if (scene === 'bars-on-banner') { // two collinear yellow bars on a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  ctx.fillStyle = Y; ctx.fillRect(160, 480, 320, 40); ctx.fillRect(540, 480, 300, 40);
} else if (scene === 'squares-on-strip') { // a row of yellow squares on a navy strip 8 px bigger than them
  ctx.fillStyle = N; ctx.fillRect(150, 442, 700, 116);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'squares-on-strip20') { // the same, strip 20 px bigger
  ctx.fillStyle = N; ctx.fillRect(140, 430, 720, 140);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'squares-in-frame') { // a row of yellow squares inside a navy rectangle outline, 8 px inside it
  ctx.strokeStyle = N; ctx.lineWidth = 10; ctx.strokeRect(137, 437, 726, 126);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'segments-in-track') { // a segmented progress bar: yellow segments in a navy track, 6 px padding
  ctx.fillStyle = N; ctx.fillRect(100, 470, 800, 60);
  ctx.fillStyle = Y; for (let k = 0; k < 6; k++) ctx.fillRect(106 + k * 130, 476, 120, 48);
} else if (scene === 'outlined-squares-on-banner') { // yellow squares, each with a 5 px red border, on a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  for (let k = 0; k < 4; k++) { ctx.fillStyle = '#d62828'; ctx.fillRect(165 + k * 180, 445, 110, 110); ctx.fillStyle = Y; ctx.fillRect(170 + k * 180, 450, 100, 100); }
} else if (scene === 'shadowed-squares-on-banner') { // yellow squares on a navy panel, each with a grey drop shadow 8 px down and right
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  for (let k = 0; k < 4; k++) { ctx.fillStyle = '#8a8a8a'; ctx.fillRect(178 + k * 180, 458, 100, 100); ctx.fillStyle = Y; ctx.fillRect(170 + k * 180, 450, 100, 100); }
} else if (scene === 'outlined-bars-on-banner') { // two collinear yellow bars, each with a 5 px red border, on a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  ctx.fillStyle = '#d62828'; ctx.fillRect(155, 475, 330, 50); ctx.fillRect(535, 475, 310, 50);
  ctx.fillStyle = Y; ctx.fillRect(160, 480, 320, 40); ctx.fillRect(540, 480, 300, 40);
} else if (scene === 'segments-in-track2') { // segments in a navy track with 2 px padding
  ctx.fillStyle = N; ctx.fillRect(100, 470, 800, 52);
  ctx.fillStyle = Y; for (let k = 0; k < 6; k++) ctx.fillRect(102 + k * 130, 472, 120, 48);
} else if (scene === 'squares-in-frame2') { // squares inside a 10 px outline, 2 px inside it
  ctx.strokeStyle = N; ctx.lineWidth = 10; ctx.strokeRect(163, 443, 674, 114);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'stripe-under-ring') { // a yellow stripe with a navy ring laid over it: three pieces, one inside the ring
  ctx.fillStyle = Y; ctx.fillRect(80, 470, 840, 60);
  ctx.strokeStyle = N; ctx.lineWidth = 40; ctx.beginPath(); ctx.arc(500, 500, 220, 0, 2 * Math.PI); ctx.stroke();
} else if (scene === 'stripe-under-ring-shield') { // the same on a grey shield panel
  ctx.fillStyle = '#9aa5b1'; ctx.fillRect(40, 200, 920, 600);
  ctx.fillStyle = Y; ctx.fillRect(40, 470, 920, 60);
  ctx.strokeStyle = N; ctx.lineWidth = 40; ctx.beginPath(); ctx.arc(500, 500, 220, 0, 2 * Math.PI); ctx.stroke();
} else if (scene === 'squares-overhang') { // a row of squares on a navy panel, the last one hanging off the panel's end
  ctx.fillStyle = N; ctx.fillRect(100, 380, 660, 240);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'squares-flush-frame-ends') { // squares inside a navy outline, end squares touching its inner left and right walls, 8 px top and bottom
  ctx.strokeStyle = N; ctx.lineWidth = 10; ctx.strokeRect(165, 437, 650, 126);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'segments-flush-frame') { // segments inside a navy outline, touching its inner top and bottom, 6 px at the ends
  ctx.strokeStyle = N; ctx.lineWidth = 10; ctx.strokeRect(95, 471, 792, 58);
  ctx.fillStyle = Y; for (let k = 0; k < 6; k++) ctx.fillRect(106 + k * 130, 476, 120, 48);
} else if (scene === 'squares-flush-bordered-panel') { // navy panel with a 6 px red border, end squares touching the border's inside
  ctx.fillStyle = '#d62828'; ctx.fillRect(164, 374, 652, 252);
  ctx.fillStyle = N; ctx.fillRect(170, 380, 640, 240);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'squares-overhang-both') { // a row of squares across a navy panel narrower than the row, both end squares hanging off
  ctx.fillStyle = N; ctx.fillRect(220, 380, 540, 240);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'columns-temple') { // a navy roof and base with four yellow columns standing between them, touching both
  ctx.fillStyle = N; ctx.beginPath(); ctx.moveTo(150, 330); ctx.lineTo(500, 150); ctx.lineTo(850, 330); ctx.closePath(); ctx.fill();
  ctx.fillRect(150, 330, 700, 40); ctx.fillRect(150, 700, 700, 50);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(200 + k * 170, 370, 90, 330);
} else if (scene === 'segments-flush-bordered-track') { // segments in a navy track with a 6 px red border, touching the border top and bottom
  ctx.fillStyle = '#d62828'; ctx.fillRect(94, 470, 812, 60);
  ctx.fillStyle = N; ctx.fillRect(100, 476, 800, 48);
  ctx.fillStyle = Y; for (let k = 0; k < 6; k++) ctx.fillRect(106 + k * 130, 476, 120, 48);
} else if (scene === 'squares-on-banner') { // a row of yellow squares on a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'bars-in-ring') { // two collinear yellow bars inside a navy ring outline (white inside is enclosed page)
  ctx.strokeStyle = N; ctx.lineWidth = 30; ctx.beginPath(); ctx.arc(500, 500, 380, 0, 2 * Math.PI); ctx.stroke();
  ctx.fillStyle = Y; ctx.fillRect(200, 480, 260, 40); ctx.fillRect(540, 480, 260, 40);
} else if (scene === 'dots-on-banner') { // a row of yellow dots on a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(220 + k * 180, 500, 50, 0, 2 * Math.PI); ctx.fill(); }
} else if (scene === 'squares-open') { // the same row of squares on the white page, no panel
  ctx.fillStyle = Y; for (let k = 0; k < 4; k++) ctx.fillRect(170 + k * 180, 450, 100, 100);
} else if (scene === 'windows') { // a navy building with a 3 x 3 grid of lit yellow windows
  ctx.fillStyle = N; ctx.fillRect(250, 150, 500, 750);
  ctx.fillStyle = Y; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) ctx.fillRect(310 + c * 150, 230 + r * 200, 80, 120);
} else if (scene === 'white-margin-squares') { // squares each in an 8 px white margin cut out of a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  for (let k = 0; k < 4; k++) { ctx.fillStyle = '#ffffff'; ctx.fillRect(162 + k * 180, 442, 116, 116); ctx.fillStyle = Y; ctx.fillRect(170 + k * 180, 450, 100, 100); }
} else if (scene === 'white-margin-bars') { // two collinear bars, each in a 6 px white margin cut out of a navy panel
  ctx.fillStyle = N; ctx.fillRect(100, 380, 800, 240);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(154, 474, 332, 52); ctx.fillRect(534, 474, 312, 52);
  ctx.fillStyle = Y; ctx.fillRect(160, 480, 320, 40); ctx.fillRect(540, 480, 300, 40);
} else if (scene === 'text-on-banner') {
  ctx.fillStyle = N; ctx.fillRect(60, 360, 880, 280);
  ctx.fillStyle = Y; ctx.font = 'bold 200px sans-serif'; ctx.textBaseline = 'middle'; ctx.fillText(process.argv[3] ?? 'TITLE', 110, 505);
}
const img = { width: S, height: S, data: new Uint8ClampedArray(ctx.getImageData(0, 0, S, S).data) };
const { image, background, crop } = cropToLogo(img);
const W = image.width, H = image.height;
const lab = imageToLab(image);
const k = Math.max(1, crop.scale / SEGMENT.EDGE_ENLARGEMENT);
const { band } = hardEdges(lab, W, H, { MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS, FINE_SIGMA: HARD_EDGE.FINE_SIGMA * k, COARSE_SIGMA: HARD_EDGE.COARSE_SIGMA * k, MIN_GRADIENT: HARD_EDGE.MIN_GRADIENT / k });
const smooth = gaussianBlur(lab, W, H, 3, 1);
const regions = segmentRegions(lab, smooth, band, W, H, background);
cleanUp(lab, regions.labels, W, H, background);
const cleaned = renumberByArea(regions.labels).labels;
const yellow = (labels: Int32Array) => { const m = new Map<number, number>(); for (let i = 0; i < labels.length; i++) { const l = labels[i]; if (!l) continue; const [r, g, b] = [image.data[i * 4], image.data[i * 4 + 1], image.data[i * 4 + 2]]; if (r > 200 && g > 140 && b < 100) m.set(l, (m.get(l) ?? 0) + 1); } return [...m.values()].filter((n) => n >= 300).sort((a, b) => b - a); };
const out: string[] = [`${scene} ${process.argv[3] ?? ''} before join: ${yellow(cleaned).length} yellow shapes`];
for (const [name, J] of [['main', mainJ], ['proto', protoJ]] as const) {
  const joined = J.joinPieces(lab, Int32Array.from(cleaned), W, H, SEGMENT.MIN_REGION * W * H);
  const y = yellow(joined); out.push(`${name}: ${y.length} yellow shapes ${JSON.stringify(y)}`);
}
console.log(out.join(' | '));
