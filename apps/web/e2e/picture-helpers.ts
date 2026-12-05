// Checking the page's picture against a version drawn in Node: the
// repainting and suggestions tests share it.
import { expect, test, type Page } from '@playwright/test';
import { versionPicture, type LogoDocument, type RgbaImage } from '@logo-rewind/engine';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { canvasImage } from './helpers.ts';

const rasterizer = new NodeRasterizer();

/**
 * In 255: a pixel of the page's picture is drawn as in Node when no channel
 * is further apart than this, premultiplied. Both draw with Skia (Node's
 * through @napi-rs/canvas), but not the same build of it.
 */
const TOLERANCE = 8;
/**
 * The share of pixels that may be further apart, a picture still counting
 * as that version drawn. Every picture measured was within 0.005%. A version
 * the picture must not be, the one before a step or the other view, has to
 * be further apart than this, so each check tells the two apart.
 */
const APART_SHARE = 0.001;

export type View = 'gradient' | 'flat';

/**
 * Checks the page's picture is the version drawn with its gradients or flat,
 * as Node draws the same SVG over the same background: no more than
 * APART_SHARE of its pixels further apart than TOLERANCE. With `not`, a
 * version or view the picture must not be (the version before a step, or
 * the other view): more than APART_SHARE of its pixels are further apart
 * from that one.
 */
export async function drawnAsInNode(page: Page, doc: LogoDocument, view: View, not?: { doc: LogoDocument; view: View }) {
  await expect(page.getByTestId('image')).toHaveAttribute('data-view', view);
  const canvas = await drawn(page);
  const apart = differing(canvas, await inNode(doc, view, canvas));
  const unlike = not && differing(canvas, await inNode(not.doc, not.view, canvas));
  const pct = (share: number) => `${(share * 100).toFixed(3)}%`;
  test.info().annotations.push({ type: 'drawn', description: `${view}: ${pct(apart)} of pixels apart from Node's${unlike === undefined ? '' : `, ${pct(unlike)} from the ${not!.view} view of the version it must not be`}` });
  expect(apart, `${view}: pixels apart from Node's`).toBeLessThanOrEqual(APART_SHARE);
  if (unlike !== undefined) expect(unlike, `${view}: pixels apart from what it must not be`).toBeGreaterThan(APART_SHARE);
}

/** A version's picture drawn in Node at a canvas's size, with its gradients or flat, over its background as the page draws it. */
async function inNode(doc: LogoDocument, view: View, size: { width: number; height: number }): Promise<RgbaImage> {
  const { content, background } = versionPicture(doc);
  if (content.kind !== 'shapes') throw new Error('The version should show shapes');
  const image = await rasterizer.rasterize(view === 'flat' ? content.flatSvg : content.svg, size.width, size.height);
  if (!background) return image;
  const out = new Uint8ClampedArray(image.data.length);
  const bg = [background.r, background.g, background.b];
  for (let i = 0; i < out.length; i += 4) {
    const a = image.data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(image.data[i + c]! * a + bg[c]! * (1 - a));
    out[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data: out };
}

/** The share of pixels of two images of one size further apart than TOLERANCE in any channel, compared premultiplied: a colour counts as far as it shows. */
function differing(a: RgbaImage, b: RgbaImage): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let apart = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const aa = a.data[i + 3]!;
    const ba = b.data[i + 3]!;
    let d = Math.abs(aa - ba);
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c]! * aa - b.data[i + c]! * ba) / 255);
    if (d > TOLERANCE) apart++;
  }
  return apart / (a.width * a.height);
}

/** The pixels of the page's picture. */
function drawn(page: Page): Promise<RgbaImage> {
  return canvasImage(page, 'image');
}
