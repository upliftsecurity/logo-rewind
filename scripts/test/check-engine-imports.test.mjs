import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findViolations, importsOf } from '../check-engine-imports.mjs';

/** A throwaway repo layout: engine/src with the given files, and an app beside it. */
function engineWith(files) {
  const root = mkdtempSync(join(tmpdir(), 'engine-imports-'));
  const src = join(root, 'engine', 'src');
  mkdirSync(join(src, 'model'), { recursive: true });
  mkdirSync(join(root, 'app', 'src'), { recursive: true });
  for (const [name, code] of Object.entries(files)) writeFileSync(join(src, name), code);
  return src;
}

describe('check-engine-imports', () => {
  it('passes imports of the engine\'s own files and declared dependencies', () => {
    const src = engineWith({
      'index.ts': "export * from './model/a.ts';\nimport { decode } from 'fast-png';\nexport type { X } from './model/a.ts';",
      'model/a.ts': "import type { Y } from '../index.ts';\nexport const a = 1; // import x from '../../app/src/no.ts'",
    });
    expect(findViolations(src, ['fast-png'])).toEqual([]);
  });

  it('fails when the engine imports app code', () => {
    const src = engineWith({ 'index.ts': "import { App } from '../../app/src/main.ts';" });
    expect(findViolations(src, [])).toEqual([expect.stringContaining('imports "../../app/src/main.ts", which is outside the engine')]);
  });

  it('fails on another workspace package, Node modules, undeclared packages and absolute paths', () => {
    const src = engineWith({
      'a.ts': "import { x } from '@logo-rewind/web';",
      'b.ts': "import { readFileSync } from 'node:fs';",
      'c.ts': "export { thing } from 'left-pad/sub';",
      'd.ts': "import '/etc/passwd';",
    });
    const v = findViolations(src, ['fast-png']).join('\n');
    expect(v).toMatch(/"@logo-rewind\/web", which is not one of the engine's dependencies/);
    expect(v).toMatch(/Node's "node:fs"/);
    expect(v).toMatch(/"left-pad\/sub", which is not one of the engine's dependencies/);
    expect(v).toMatch(/absolute path "\/etc\/passwd"/);
  });

  it('fails on imports types can\'t see', () => {
    const src = engineWith({
      'a.ts': "const fs = require('fs');",
      'b.ts': 'const m = await import(somePath);',
      'c.ts': "const m = await import('../../app/src/x.ts');",
      'd.ts': '/// <reference lib="dom" />\nexport {};',
    });
    const v = findViolations(src, []).join('\n');
    expect(v).toMatch(/a\.ts: uses require\(\)/);
    expect(v).toMatch(/b\.ts: uses a dynamic import that is not a plain string/);
    expect(v).toMatch(/c\.ts: imports "..\/..\/app\/src\/x.ts", which is outside the engine/);
    expect(v).toMatch(/d\.ts: uses a \/\/\/ <reference> directive/);
  });

  it('reads multi-line imports and ignores ones in comments', () => {
    expect(importsOf("import {\n  a,\n  b,\n} from './x.ts';\n/* import c from 'y'; */").specs).toEqual(['./x.ts']);
  });
});
