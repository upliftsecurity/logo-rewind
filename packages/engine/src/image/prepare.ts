import type { LogoDocument, RgbaImage, VersionId } from '../model/types.ts';
import { resizeArea } from './image.ts';

/** Images whose longer side is over this are scaled down to it. */
export const WORKING_SIZE = 2048;

export interface PreparedImage {
  image: RgbaImage;
  /** Working size divided by original size: 1 when the image was small enough. */
  scale: number;
}

/**
 * The working copy of an opened image: unchanged when its longer side is at
 * most `maxSide`, otherwise scaled down so the longer side is `maxSide`.
 * Transparency is kept.
 */
export function prepareImage(image: RgbaImage, maxSide: number = WORKING_SIZE): PreparedImage {
  const longer = Math.max(image.width, image.height);
  if (longer <= maxSide) return { image, scale: 1 };
  const scale = maxSide / longer;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  return { image: resizeArea(image, width, height), scale };
}

/** The layer id of the working image in a new document. */
export const SOURCE_LAYER_ID = 'source';

/** A new document holding the working image as its only layer. */
export function createDocument(image: RgbaImage, version: VersionId): LogoDocument {
  return {
    version,
    width: image.width,
    height: image.height,
    background: null,
    layers: [
      {
        kind: 'image',
        id: SOURCE_LAYER_ID,
        bounds: { x: 0, y: 0, width: image.width, height: image.height },
        image,
      },
    ],
    gradients: [],
    shapes: [],
    regions: [],
  };
}
