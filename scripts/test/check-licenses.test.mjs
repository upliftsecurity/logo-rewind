import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTICES, VTRACER_WASM, checkLockfile, licenseAllowed, missingCrateNotices, missingNotices, shippedPackages, wasmCrates } from '../check-licenses.mjs';

const allowed = ['MIT', 'ISC', 'Apache-2.0', 'Zlib'];

describe('licenseAllowed', () => {
  it('reads SPDX expressions', () => {
    expect(licenseAllowed('MIT', allowed)).toBe(true);
    expect(licenseAllowed('GPL-3.0-only', allowed)).toBe(false);
    expect(licenseAllowed('(MIT OR GPL-3.0-only)', allowed)).toBe(true);
    expect(licenseAllowed('(MIT AND Zlib)', allowed)).toBe(true);
    expect(licenseAllowed('(MIT AND MPL-2.0)', allowed)).toBe(false);
    expect(licenseAllowed('MIT OR (GPL-2.0 AND ISC)', allowed)).toBe(true);
    expect(licenseAllowed('GPL-2.0 OR (MPL-2.0 AND ISC)', allowed)).toBe(false);
    expect(licenseAllowed('mit', allowed)).toBe(false);
  });

  it('accepts an exception only when the whole "A WITH B" is allowed', () => {
    expect(licenseAllowed('Apache-2.0 WITH LLVM-exception', allowed)).toBe(false);
    expect(licenseAllowed('Apache-2.0 WITH LLVM-exception', [...allowed, 'Apache-2.0 WITH LLVM-exception'])).toBe(true);
  });

  it('rejects missing and unreadable licenses', () => {
    expect(licenseAllowed(undefined, allowed)).toBe(false);
    expect(licenseAllowed('', allowed)).toBe(false);
    expect(licenseAllowed('(MIT', allowed)).toBe(false);
    expect(licenseAllowed('MIT OR', allowed)).toBe(false);
    expect(licenseAllowed('SEE LICENSE IN LICENSE.md', allowed)).toBe(false);
  });
});

describe('checkLockfile', () => {
  const lock = {
    packages: {
      '': { name: 'root', license: 'MIT' },
      'packages/engine': { name: '@logo-rewind/engine', version: '0.0.0', license: 'MIT' },
      'node_modules/@logo-rewind/engine': { resolved: 'packages/engine', link: true },
      'node_modules/good': { version: '1.0.0', license: 'ISC' },
      'node_modules/a/node_modules/bad': { version: '2.0.0', license: 'MPL-2.0', dev: true },
      'node_modules/@scope/none': { version: '3.0.0' },
      'node_modules/excused': { version: '4.0.0', license: 'WTFPL' },
    },
  };

  it('checks every package, nested and dev ones included, and honours per-package exceptions', () => {
    const { checked, problems } = checkLockfile(lock, { allowed, packages: { 'excused@4.0.0': 'agreed with the owner' } });
    expect(checked).toBe(5);
    expect(problems).toEqual([
      'bad@2.0.0 (node_modules/a/node_modules/bad): MPL-2.0',
      '@scope/none@3.0.0 (node_modules/@scope/none): no license recorded',
    ]);
  });

  it('passes on this repository\'s lockfile', () => {
    const repoLock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
    const allowlist = JSON.parse(readFileSync(new URL('../../license-allowlist.json', import.meta.url), 'utf8'));
    expect(checkLockfile(repoLock, allowlist).problems).toEqual([]);
  });
});

describe('third-party notices', () => {
  const lock = {
    packages: {
      'apps/web': { dependencies: { '@logo-rewind/engine': '^0.0.0', ui: '^1.0.0' }, devDependencies: { tester: '^1.0.0' } },
      'packages/engine': { dependencies: { png: '^2.0.0' }, devDependencies: { canvas: '^1.0.0' } },
      'node_modules/@logo-rewind/engine': { resolved: 'packages/engine', link: true },
      'node_modules/ui': { version: '1.0.0', dependencies: { tiny: '^1.0.0' } },
      'node_modules/png': { version: '2.0.0', dependencies: { tiny: '^2.0.0', zip: '^1.0.0' }, optionalDependencies: { speedup: '^1.0.0' } },
      'node_modules/png/node_modules/tiny': { version: '2.0.0' },
      'node_modules/tiny': { version: '1.0.0' },
      'node_modules/zip': { version: '1.0.0', dependencies: { png: '^2.0.0' } },
      'node_modules/speedup': { version: '1.0.0' },
      'node_modules/tester': { version: '1.0.0', dev: true },
      'node_modules/canvas': { version: '1.0.0', dev: true },
    },
  };

  it('lists what the site\'s code can come from: dependencies and theirs, through the workspace\'s packages, never dev dependencies', () => {
    expect(shippedPackages(lock, 'apps/web')).toEqual(['png', 'speedup', 'tiny', 'ui', 'zip']);
  });

  it('finds a notice by its heading, and wants its license text after it', () => {
    const mit = 'Copyright (c) 2020 Someone\n\nPermission is hereby granted, free of charge, ...';
    const notices = `Third-party software\n\n===\nui\nhttps://example.com/ui\nMIT\n===\n\n${mit}\n\n===\nA tracer (tiny), its file\nMIT\n===\n\n${mit}\n\n===\npng\nMIT\n===\n\nSee the website.\n`;
    expect(missingNotices(['png', 'tiny', 'ui', 'zip'], notices)).toEqual(['png', 'zip']);
  });

  it('reads the Rust crates a WebAssembly file names, and finds their notices by heading and version', () => {
    const bytes = Buffer.from('\0/cargo/registry/src/index-1/zune-jpeg-0.5.15/src/lib.rs\0x image-0.25.10/src/a.rs flo_curves-0.3.1/src/b.rs flo_curves-0.8.1/src/c.rs zune-jpeg-0.5.15/src/d.rs /rustc/abc/library/core/src/x.rs', 'latin1');
    const crates = wasmCrates(bytes);
    expect(crates).toEqual([
      { name: 'flo_curves', version: '0.3.1' },
      { name: 'flo_curves', version: '0.8.1' },
      { name: 'image', version: '0.25.10' },
      { name: 'zune-jpeg', version: '0.5.15' },
    ]);
    const notices = '===\nflo_curves 0.3.1 and 0.8.1\nApache-2.0\n===\n\ntext\n===\nimage 0.25.9\nMIT\n===\n\ntext\n===\nzune-jpeg 0.5.15, in something\n===\n';
    expect(missingCrateNotices(crates, notices)).toEqual([{ name: 'image', version: '0.25.10' }]);
  });

  it('passes on this repository: every package the site ships has a notice', () => {
    const repoLock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
    const shipped = shippedPackages(repoLock, 'apps/web');
    expect(shipped).toEqual(expect.arrayContaining(['@visioncortex/vtracer', 'preact']));
    expect(missingNotices(shipped, readFileSync(new URL(`../../${NOTICES}`, import.meta.url), 'utf8'))).toEqual([]);
  });

  it('passes on this repository: every Rust crate VTracer\'s WebAssembly file names has a notice', () => {
    const crates = wasmCrates(readFileSync(new URL(`../../${VTRACER_WASM}`, import.meta.url)));
    expect(crates.map((c) => c.name)).toEqual(expect.arrayContaining(['image', 'visioncortex', 'dlmalloc', 'hashbrown']));
    expect(missingCrateNotices(crates, readFileSync(new URL(`../../${NOTICES}`, import.meta.url), 'utf8'))).toEqual([]);
  });
});
