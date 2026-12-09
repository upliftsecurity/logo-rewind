// The original image's own hard edges on the measuring frame. Fitting reads
// them where the shape-label map's pixel steps leave a round part just past
// #1's 2 px of its circle, to tell a round part the image draws within 2 px
// from a stretch of curve that only lies near some circle (features.ts).
import type { Frame } from '../measure/frame.ts';
import { compositeOver, imageToLab } from '../measure/color-math.ts';
import { hardEdges } from '../measure/hard-edges.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import type { Color, ImageLayer, LogoDocument, Point, RgbaImage } from '../model/types.ts';

/** Points along the original image's hard edges, on a measuring frame: each where the detector places an edge across its pixel. */
export type OriginalEdges = (f: Frame) => Point[];

const WHITE: Color = { r: 255, g: 255, b: 255 };
const BLACK: Color = { r: 0, g: 0, b: 0 };

/** Each image's hard-edge centre-line pixels and where the edge lies across each, by the backgrounds it was read over: found once per image. */
const detected = new WeakMap<RgbaImage, Map<string, { at: Int32Array; dx: Float32Array; dy: Float32Array }>>();

/**
 * The document's original image's hard edges (OriginalEdges), detected when
 * first asked for, over the document's background, or over white and over
 * black where it has none, as the evaluation reads the original's own edges
 * (EVALUATION.md); undefined where the document keeps no original image.
 */
export function originalEdges(doc: LogoDocument): OriginalEdges | undefined {
  const source = doc.layers.find((l): l is ImageLayer => l.kind === 'image' && l.id === SOURCE_LAYER_ID);
  if (!source) return undefined;
  const backgrounds = doc.background ? [doc.background] : [WHITE, BLACK];
  return (f) => {
    const img = source.image;
    const { width: w, height: h } = img;
    const key = backgrounds.map((c) => `${c.r},${c.g},${c.b}`).join(';');
    let byImage = detected.get(img);
    if (!byImage) detected.set(img, (byImage = new Map()));
    let found = byImage.get(key);
    if (!found) {
      const thin = new Uint8Array(w * h);
      const ox = new Float32Array(w * h);
      const oy = new Float32Array(w * h);
      for (const bg of backgrounds) {
        const e = hardEdges(imageToLab(compositeOver(img, bg)), w, h);
        for (let i = 0; i < w * h; i++) {
          if (e.thin[i] && !thin[i]) [thin[i], ox[i], oy[i]] = [1, e.offsetX[i]!, e.offsetY[i]!];
        }
      }
      const at: number[] = [];
      for (let i = 0; i < w * h; i++) if (thin[i]) at.push(i);
      found = { at: Int32Array.from(at), dx: Float32Array.from(at, (i) => ox[i]!), dy: Float32Array.from(at, (i) => oy[i]!) };
      byImage.set(key, found);
    }
    const edge = found;
    const sx = (f.scale * source.bounds.width) / w;
    const sy = (f.scale * source.bounds.height) / h;
    const tx = (source.bounds.x - f.originX) * f.scale;
    const ty = (source.bounds.y - f.originY) * f.scale;
    return Array.from(edge.at, (i, k) => {
      const x = i % w;
      const y = (i - x) / w;
      return { x: (x + 0.5 + edge.dx[k]!) * sx + tx, y: (y + 0.5 + edge.dy[k]!) * sy + ty };
    });
  };
}
