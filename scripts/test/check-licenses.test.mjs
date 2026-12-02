import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTICES, checkLockfile, licenseAllowed, missingNotices, shippedPackages } from '../check-licenses.mjs';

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

  it('passes on this repository: every package the site ships has a notice', () => {
    const repoLock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
    const shipped = shippedPackages(repoLock, 'apps/web');
    expect(shipped).toEqual(expect.arrayContaining(['@visioncortex/vtracer', 'preact']));
    expect(missingNotices(shipped, readFileSync(new URL(`../../${NOTICES}`, import.meta.url), 'utf8'))).toEqual([]);
  });
});
