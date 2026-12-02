// The test logos in fixtures/logos, offered in development and in the
// fixtures build the browser tests use. The production build leaves this
// module out, so the owner's logos are not published with the site.
import type { FixtureManifest } from '@logo-rewind/fixtures';

const manifests = import.meta.glob<FixtureManifest>('../../../fixtures/logos/*/manifest.json', { eager: true, import: 'default' });
const images = import.meta.glob<string>('../../../fixtures/logos/*/source.png', { query: '?url', import: 'default' });

export interface TestLogo {
  id: string;
  width: number;
  height: number;
  transparent: boolean;
  derived: boolean;
  /** Where source.png is served from. */
  url: () => Promise<string>;
}

export const TEST_LOGOS: TestLogo[] = Object.entries(manifests)
  .map(([path, m]) => {
    const load = images[path.replace(/manifest\.json$/, 'source.png')];
    if (!load) throw new Error(`No source.png beside ${path}`);
    return { id: m.id, width: m.width, height: m.height, transparent: m.background === null, derived: !!m.derivedFrom, url: load };
  })
  .sort((a, b) => a.id.localeCompare(b.id));
