import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkLockfile, licenseAllowed } from '../check-licenses.mjs';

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
