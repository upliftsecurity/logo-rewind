// How each derived fixture is made from another fixture. scripts/derive.ts
// writes them; a test checks that every derived source.png still matches.
import type { RgbaImage } from '@logo-rewind/engine';
import { hexToRgb, removeBackground } from './derive.ts';

export interface DerivedRecipe {
  from: string;
  make(source: RgbaImage): RgbaImage;
}

export const DERIVED: Record<string, DerivedRecipe> = {
  // The only transparent fixture. The eye is drawn in three flat colours on
  // flat white, so its background comes off cleanly.
  'concept-d-kansei-eye-transparent': {
    from: 'concept-d-kansei-eye',
    make: (source) => removeBackground(source, hexToRgb('#fefefe'), ['#011e50', '#02a4a0', '#684293'].map(hexToRgb)),
  },
};
