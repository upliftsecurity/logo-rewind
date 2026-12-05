// The material the owner judges from (#11, "What the owner does"): the
// small-size check's views of v1's result at 16 and 32 px. Written outside the
// repository, beside the held-out logos.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkSmallSizes,
  colorToHex,
  encodePng,
  type LogoDocument,
  type Rasterizer,
  type RgbaImage,
  type SmallSizeView,
} from '@logo-rewind/engine';

/** The sizes #1's small-size target names. */
export const JUDGED_SIZES = [16, 32] as const;

/** A view's warnings, as the material lists them. */
export interface ViewWarnings {
  size: number;
  density: number;
  background: string;
  version: string;
  warnings: { kind: string; borderline: boolean; message: string }[];
  /** The preview's file, beside the page. */
  file: string;
}

/** Each warning kind's colour where the marked previews show it. */
const MARK: Record<string, [number, number, number]> = { thin: [230, 0, 120], gap: [0, 150, 255], contrast: [255, 140, 0] };

/** A preview enlarged `k` times, each pixel a block; with `marks`, the warned pixels outlined in their kind's colour. */
function magnified(img: RgbaImage, k: number, marks: SmallSizeView['warnings'] = []): RgbaImage {
  const W = img.width * k;
  const H = img.height * k;
  const data = new Uint8ClampedArray(W * H * 4);
  const mark = new Map<number, [number, number, number]>();
  for (const w of marks) for (const p of w.pixels) mark.set(p, MARK[w.kind] ?? [255, 0, 0]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = Math.floor(y / k) * img.width + Math.floor(x / k);
      const edge = x % k === 0 || y % k === 0 || x % k === k - 1 || y % k === k - 1;
      const m = mark.get(p);
      const o = (y * W + x) * 4;
      if (m && edge) data.set([...m, 255], o);
      else data.set(img.data.subarray(p * 4, p * 4 + 4), o);
    }
  }
  return { width: W, height: H, data };
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The small-size check run on v1's result at 16 and 32 px, at standard and
 * double density, on the light and dark tab backgrounds, in the gradient and
 * flat versions, as the app shows them: each view at its own size, magnified,
 * and magnified with its warnings marked, on a page listing every warning.
 */
export async function smallSizeMaterial(doc: LogoDocument, title: string, dir: string, rasterizer: Rasterizer): Promise<ViewWarnings[]> {
  mkdirSync(dir, { recursive: true });
  const report = await checkSmallSizes(doc, { rasterizer, sizes: JUDGED_SIZES });
  const out: ViewWarnings[] = [];
  const rows: string[] = [];
  for (const v of report.views) {
    const name = `${v.size}px-${v.density}x-${colorToHex(v.background).slice(1)}-${v.version}`;
    const k = Math.max(1, Math.round(256 / v.side));
    writeFileSync(join(dir, `${name}.png`), encodePng(v.preview));
    writeFileSync(join(dir, `${name}-magnified.png`), encodePng(magnified(v.preview, k)));
    writeFileSync(join(dir, `${name}-marked.png`), encodePng(magnified(v.preview, k, v.warnings)));
    const warnings = v.warnings.map((w) => ({ kind: w.kind, borderline: w.borderline, message: w.message }));
    out.push({ size: v.size, density: v.density, background: colorToHex(v.background), version: v.version, warnings, file: `${name}.png` });
    rows.push(`<tr>
  <td>${v.size} px at ${v.density}x<br>${colorToHex(v.background)}<br>${v.version}</td>
  <td><img src="${name}.png" width="${v.size}" height="${v.size}" alt=""></td>
  <td><img src="${name}-magnified.png" alt=""></td>
  <td><img src="${name}-marked.png" alt=""></td>
  <td>${warnings.length ? `<ol>${warnings.map((w) => `<li>${w.kind}${w.borderline ? ' (borderline)' : ''}: ${escape(w.message)}</li>`).join('')}</ol>` : 'No warnings.'}</td>
</tr>`);
  }
  writeFileSync(
    join(dir, 'index.html'),
    `<!doctype html>
<meta charset="utf-8">
<title>${escape(title)}: 16 and 32 px</title>
<style>body{font:14px system-ui;margin:24px}td{vertical-align:top;padding:8px;border-top:1px solid #ccc}img{image-rendering:pixelated}</style>
<h1>${escape(title)} at 16 and 32 px</h1>
<p>v1's result with no help, as Logo Rewind's small-size check shows it. Each row: the view at its real size, magnified, and magnified with the check's warnings outlined (thin parts pink, gaps blue, faint colours orange).</p>
<p>For #1's target, say whether the logo is readable at 16 px and at 32 px, and name any outlined spot that really looks broken. A warning you don't name counts as not real.</p>
<h2>Warnings in each view</h2>
<table><tr><th>View</th><th>Thin</th><th>Gap</th><th>Faint colour</th></tr>
${out.map((v) => `<tr><td>${v.size} px at ${v.density}x, ${v.background}, ${v.version}</td>${(['thin', 'gap', 'contrast'] as const).map((k) => `<td>${v.warnings.filter((w) => w.kind === k).length}</td>`).join('')}</tr>`).join('\n')}
</table>
<p>16 px at 2x and 32 px at 1x draw the same device pixels, so they share their warnings.</p>
<h2>The views</h2>
<table>${rows.join('\n')}</table>
`,
  );
  return out;
}

/** The page that tells the owner what the material is and what to do with it, for the folder holding every logo's. */
export function ownerGuide(ids: readonly string[]): string {
  return `# Phase 9: what the owner judges

Logo Rewind v1 has been run with no help on each held-out logo. One of #1's
targets needs you, for each logo:

**16 and 32 px**: open \`<logo>/small-sizes/index.html\`. Say whether the
logo is readable at 16 px and at 32 px, and name any outlined spot that
really looks broken. A warning you don't name counts as not real. The target
is met when the logo reads at both sizes and you name no spot as broken.

The logos: ${ids.join(', ')}.

Everything here was made from the held-out logos: keep it out of the
repository.
`;
}
