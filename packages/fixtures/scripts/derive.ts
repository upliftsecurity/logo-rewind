// Writes every derived fixture's source.png from its recipe (src/derived.ts).
// Run with `npm run derive -w @logo-rewind/fixtures` after changing a recipe.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodePng } from '@logo-rewind/engine';
import { DERIVED } from '../src/derived.ts';
import { FIXTURES_DIR, loadFixture } from '../src/node.ts';

for (const [id, recipe] of Object.entries(DERIVED)) {
  const image = recipe.make(loadFixture(recipe.from).image);
  mkdirSync(join(FIXTURES_DIR, id), { recursive: true });
  writeFileSync(join(FIXTURES_DIR, id, 'source.png'), encodePng(image));
  console.log(`${id}: ${image.width}×${image.height} from ${recipe.from}`);
}
