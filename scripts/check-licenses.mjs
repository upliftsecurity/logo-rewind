#!/usr/bin/env node
// Fails when any package in package-lock.json, direct or indirect, dev or
// not, has a license outside the allowlist in license-allowlist.json.
// npm records each package's license in the lockfile, so this needs no
// install and sees optional platform packages that aren't installed here.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function tokenize(expr) {
  return expr.replace(/([()])/g, ' $1 ').trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether an SPDX license expression is acceptable: an id on the allowlist;
 * A OR B when either side is; A AND B when both are. A WITH exception is
 * acceptable only if the whole "A WITH exception" is on the allowlist.
 * Anything unreadable is not acceptable.
 */
export function licenseAllowed(expr, allowed) {
  if (typeof expr !== 'string' || expr.trim() === '') return false;
  const tokens = tokenize(expr);
  let i = 0;
  const peek = () => tokens[i];
  const orExpr = () => {
    let v = andExpr();
    while (peek()?.toUpperCase() === 'OR') {
      i++;
      const r = andExpr();
      v = v || r;
    }
    return v;
  };
  const andExpr = () => {
    let v = atom();
    while (peek()?.toUpperCase() === 'AND') {
      i++;
      const r = atom();
      v = v && r;
    }
    return v;
  };
  const atom = () => {
    const t = tokens[i++];
    if (t === undefined) throw new Error('unexpected end');
    if (t === '(') {
      const v = orExpr();
      if (tokens[i++] !== ')') throw new Error('missing )');
      return v;
    }
    if (t === ')' || ['AND', 'OR', 'WITH'].includes(t.toUpperCase())) throw new Error(`unexpected ${t}`);
    if (peek()?.toUpperCase() === 'WITH') {
      i++;
      const exception = tokens[i++];
      if (exception === undefined) throw new Error('missing exception');
      return allowed.includes(`${t} WITH ${exception}`);
    }
    return allowed.includes(t);
  };
  try {
    const v = orExpr();
    return i === tokens.length && v;
  } catch {
    return false;
  }
}

/** Problems with the lockfile's packages under the allowlist; empty when all pass. */
export function checkLockfile(lock, allowlist) {
  const problems = [];
  let checked = 0;
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (path === '' || entry.link) continue;
    checked++;
    const name = entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const id = `${name}@${entry.version ?? '?'}`;
    if (allowlist.packages?.[id]) continue;
    if (!licenseAllowed(entry.license, allowlist.allowed)) {
      problems.push(`${id} (${path}): ${entry.license ?? 'no license recorded'}`);
    }
  }
  return { checked, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const lock = JSON.parse(readFileSync(join(repo, 'package-lock.json'), 'utf8'));
  const allowlist = JSON.parse(readFileSync(join(repo, 'license-allowlist.json'), 'utf8'));
  const { checked, problems } = checkLockfile(lock, allowlist);
  if (problems.length) {
    console.error(
      `These packages' licenses are not on the allowlist (license-allowlist.json):\n- ${problems.join('\n- ')}`,
    );
    process.exit(1);
  }
  console.log(`All ${checked} packages have allowed licenses.`);
}
