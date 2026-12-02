// Separation's warnings: effects v1 doesn't rebuild (texture, photo-like
// detail, sparkles). The shading-order warning is checked on the test logos
// (packages/fixtures/test/separation.test.ts).
import { describe, expect, test } from 'vitest';
import {
  EFFECTS,
  SEPARATION_LAYERS,
  createDocument,
  documentToSvg,
  separate,
  svgToDocument,
  validateDocument,
  type LabelLayer,
  type LogoDocument,
  type RgbaImage,
} from '../src/index.ts';
import { crossingImages, paintImages, photoLikeImage, sparklesImage, texturedImage, viaJpeg } from './separate-helpers.ts';

const warningsOf = (doc: LogoDocument) => (doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer).warnings!;
const kinds = (img: RgbaImage) => warningsOf(separate(createDocument(img, 'v'))).map((w) => w.kind);

describe('the effects warning', { timeout: 180_000 }, () => {
  test('fires on a textured image, and says where', () => {
    const doc = separate(createDocument(texturedImage(), 'v'));
    expect(validateDocument(doc)).toEqual([]);
    const w = warningsOf(doc);
    expect(w.map((x) => x.kind)).toEqual(['texture']);
    const texture = w[0]!;
    if (texture.kind !== 'texture') throw new Error('expected texture');
    expect(texture.share).toBeGreaterThan(EFFECTS.TEXTURE_SHARE);
    expect(texture.places).toHaveLength(1);
    expect(texture.places[0]!.width).toBeGreaterThan(doc.width / 2);
    const { document } = svgToDocument(documentToSvg(doc));
    expect(warningsOf(document)).toStrictEqual(w);
  });

  test('fires on a photo-like image', () => {
    expect(kinds(photoLikeImage())).toEqual(['texture']);
  });

  test('fires on sparkles, around the logo and over it, and lists them', () => {
    const doc = separate(createDocument(sparklesImage(30), 'v'));
    const w = warningsOf(doc);
    expect(w.map((x) => x.kind)).toEqual(['sparkles']);
    const sparkles = w[0]!;
    if (sparkles.kind !== 'sparkles') throw new Error('expected sparkles');
    expect(sparkles.count).toBeGreaterThanOrEqual(EFFECTS.SPARKLE_COUNT);
    expect(sparkles.places).toHaveLength(sparkles.count);
    // Most lie outside the frame: the crop leaves them out of the logo's box.
    expect(sparkles.places.filter((b) => b.x < 0 || b.y < 0 || b.x >= doc.width || b.y >= doc.height).length).toBeGreaterThan(0);
  });

  test('does not fire on a few sparkles', () => {
    expect(kinds(sparklesImage(5))).toEqual([]);
  });

  test('does not fire on clean shapes, as PNG or JPEG', async () => {
    const cut = crossingImages().get('cut')!;
    const radial3 = paintImages().get('radial3')!.image;
    for (const img of [cut, radial3, await viaJpeg(cut, '4:2:0'), await viaJpeg(radial3, '4:2:0')]) expect(kinds(img)).toEqual([]);
  });
});
