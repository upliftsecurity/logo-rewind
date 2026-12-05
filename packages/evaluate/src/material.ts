// The material the owner judges and times from (#11, "What the owner does"):
// the small-size check's views of v1's result at 16 and 32 px, and v1's SVGs
// for the touch-up with a sheet to time it on. Written outside the repository,
// beside the held-out logos.
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  checkSmallSizes,
  colorToHex,
  encodePng,
  exportSvg,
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
  <td>${warnings.length ? `<ol>${warnings.map((w) => `<li>${w.kind}${w.borderline ? ' (borderline)' : ''}: ${escape(w.message)} <b>Real? yes / no</b></li>`).join('')}</ol>` : 'No warnings.'}</td>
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
<p>For #1's target, say for each warning whether it is real, and whether the logo is readable at 16 px and at 32 px.</p>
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
  return `# Phase 9: what the owner judges and times

Logo Rewind v1 has been run with no help on each held-out logo. Two of #1's
targets need you, or a designer, for each logo:

1. **16 and 32 px**: open \`<logo>/small-sizes/index.html\`. For each
   warning the small-size check raises, say whether it is real; and say
   whether the logo is readable at 16 px and at 32 px. The target is met
   when no warning you judge real is raised and the logo reads at both
   sizes.
2. **Touch-up time**: in \`<logo>/touch-up/\`, time how long it takes to
   bring v1's result to a logo you would use as it is, and fill in
   \`TIMING.md\`. The target is 15 minutes or less.

The logos: ${ids.join(', ')}.

Everything here was made from the held-out logos: keep it out of the
repository.
`;
}

/**
 * The touch-up material: the original, v1's two SVGs, and a sheet for the
 * time taken and what was fixed.
 */
export function touchUpMaterial(doc: LogoDocument, title: string, originalPath: string, dir: string): void {
  mkdirSync(dir, { recursive: true });
  copyFileSync(originalPath, join(dir, basename(originalPath)));
  const id = basename(originalPath, '.png');
  writeFileSync(join(dir, `${id}-v1.svg`), exportSvg(doc, { version: 'gradient' }));
  writeFileSync(join(dir, `${id}-v1-flat.svg`), exportSvg(doc, { version: 'flat' }));
  writeFileSync(
    join(dir, 'TIMING.md'),
    `# ${title}: touch-up time

The original is \`${basename(originalPath)}\`. v1's result, made with no help, is
\`${id}-v1.svg\` (with its fades) and \`${id}-v1-flat.svg\` (one colour per shape,
for small sizes).

Start the clock with v1's result open, and stop it when the logo is one you
would use as it is. Any tool counts: Logo Rewind's own (open the original in
it and run Separate, Trace, Fit and Repaint to reach the same result, then use
its suggestions or paint by hand) and any editor (Figma, Illustrator,
Inkscape).

- Who timed it:
- Tools used:
- Minutes:
- What was fixed:
- Anything left unfixed, and why:
`,
  );
}
