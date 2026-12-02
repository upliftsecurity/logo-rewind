// Render SVG to RGBA pixels with resvg, and matte rasters for small sizes.
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import { createImage } from './image.mjs';
import { resampleRect } from './resample.mjs';

/** Render an SVG string so that its width is `width` px (height follows the viewBox). Returns RGBA. */
export function renderSvg(svg, width, { background, crisp = false } = {}) {
  const opts = { fitTo: { mode: 'width', value: width }, shapeRendering: crisp ? 0 : 2, imageRendering: 0 };
  if (background) opts.background = background;
  const r = new Resvg(svg, opts).render();
  const png = PNG.sync.read(r.asPng());
  return { width: png.width, height: png.height, data: new Uint8Array(png.data) };
}

/**
 * Wrap an SVG so that it renders as a square of side `size` px, showing the
 * square around the logo box (the logo's longer side fills the square).
 */
export function squareView(svg, logoBox) {
  const side = Math.max(logoBox.w, logoBox.h);
  const x = logoBox.x + logoBox.w / 2 - side / 2, y = logoBox.y + logoBox.h / 2 - side / 2;
  return svg.replace(/<svg\b[^>]*>/, (root) => root
    .replace(/\swidth="[^"]*"/, ` width="${side}"`)
    .replace(/\sheight="[^"]*"/, ` height="${side}"`)
    .replace(/\sviewBox="[^"]*"/, ` viewBox="${x} ${y} ${side} ${side}"`));
}

/**
 * Colour-to-alpha (as in GIMP): the most transparent RGBA that, composited
 * over `bg`, gives the original pixel. Used to lift a raster logo off its
 * background for the light/dark comparisons.
 */
export function colourToAlpha(img, bg) {
  const out = createImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    let a = 0;
    for (let c = 0; c < 3; c++) {
      const v = img.data[i + c] / 255, b = bg[c] / 255;
      let ac = 0;
      if (v > b) ac = (v - b) / (1 - b || 1);
      else if (v < b) ac = (b - v) / (b || 1);
      a = Math.max(a, ac);
    }
    out.data[i + 3] = Math.round(a * 255);
    for (let c = 0; c < 3; c++) {
      const v = img.data[i + c] / 255, b = bg[c] / 255;
      out.data[i + c] = a > 0 ? Math.max(0, Math.min(255, Math.round(((v - b) / a + b) * 255))) : 0;
    }
  }
  return out;
}

/** Downscale an RGBA raster's square logo view to `size` px (premultiplied). */
export function rasterSquare(rgba, logoBox, size) {
  const side = Math.max(logoBox.w, logoBox.h);
  const x = logoBox.x + logoBox.w / 2 - side / 2, y = logoBox.y + logoBox.h / 2 - side / 2;
  // Premultiply, resample colour and alpha separately, un-premultiply.
  const pre = createImage(rgba.width, rgba.height), alpha = createImage(rgba.width, rgba.height);
  for (let i = 0; i < rgba.data.length; i += 4) {
    const a = rgba.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) pre.data[i + c] = Math.round(rgba.data[i + c] * a);
    alpha.data[i] = alpha.data[i + 1] = alpha.data[i + 2] = rgba.data[i + 3];
    pre.data[i + 3] = alpha.data[i + 3] = 255;
  }
  const pc = resampleRect(pre, x, y, side, side, size, size);
  const ac = resampleRect(alpha, x, y, side, side, size, size);
  const out = createImage(size, size);
  for (let i = 0; i < out.data.length; i += 4) {
    const a = ac.data[i];
    out.data[i + 3] = a;
    for (let c = 0; c < 3; c++) out.data[i + c] = a ? Math.min(255, Math.round(pc.data[i + c] * 255 / a)) : 0;
  }
  return out;
}
