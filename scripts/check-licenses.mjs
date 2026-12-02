#!/usr/bin/env node
// Fails when any package in package-lock.json, direct or indirect, dev or
// not, has a license outside the allowlist in license-allowlist.json, or
// when code the site serves has no notice in the third-party notices it
// serves with it (apps/web/public/third-party-notices.txt): an npm package
// its scripts can come from, or a Rust crate VTracer's WebAssembly file
// names. npm records each package's license and dependencies in the
// lockfile, so the npm checks need no install and see optional platform
// packages that aren't installed here; the crates are read from the
// installed file.
import { existsSync, readFileSync } from 'node:fs';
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

/** Where npm installed `name` for the package at `from`: its own node_modules, or the nearest above. */
function resolveDependency(packages, from, name) {
  let base = from;
  for (;;) {
    const path = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[path]) return path;
    if (!base) return null;
    const up = base.lastIndexOf('/node_modules/');
    base = up >= 0 ? base.slice(0, up) : '';
  }
}

/**
 * The packages the code of the workspace at `from` can come from: its
 * dependencies and theirs, never dev dependencies, following the
 * workspace's own packages to their dependencies. Sorted by name.
 */
export function shippedPackages(lock, from) {
  const packages = lock.packages ?? {};
  const found = new Set();
  const seen = new Set();
  const visit = (at) => {
    if (seen.has(at)) return;
    seen.add(at);
    const entry = packages[at] ?? {};
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const path = resolveDependency(packages, at, name);
      if (!path) continue;
      const dep = packages[path];
      if (dep.link) {
        visit(dep.resolved);
      } else {
        found.add(name);
        visit(path);
      }
    }
  };
  visit(from);
  return [...found].sort();
}

/**
 * The names among `names` with no notice in `notices`: a section whose
 * heading has the name on a line of its own, or in brackets, followed by
 * its license text: a copyright line and the license's terms (MIT's and
 * ISC's "Permission ...", BSD's "Redistribution ...", or Apache's "Licensed
 * under ..."). Sections are divided by lines of `=`.
 */
export function missingNotices(names, notices) {
  const sections = notices.split(/^=+$/m);
  return names.filter((name) => {
    const at = sections.findIndex((s) => s.split('\n').some((line) => line === name || line.includes(`(${name})`)));
    const text = sections[at + 1] ?? '';
    return at < 0 || !/Copyright/.test(text) || !/Permission|Redistribution|Licensed under/.test(text);
  });
}

/**
 * The Rust crates whose sources a WebAssembly file names (`<crate>-<version>/src/`
 * paths, which Rust keeps for panic messages), each once, sorted. Not every
 * crate compiled in leaves one, so this is a floor, not the whole list.
 */
export function wasmCrates(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const found = new Map();
  for (const [, name, version] of text.matchAll(/([A-Za-z0-9_-]+?)-(\d+\.\d+\.\d+)\/src\//g)) found.set(`${name} ${version}`, { name, version });
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The crates among `crates` with no notice: a heading line `<name> <versions>` naming the version. */
export function missingCrateNotices(crates, notices) {
  const lines = notices.split('\n');
  return crates.filter(({ name, version }) =>
    !lines.some((line) => line.startsWith(`${name} `) && line.slice(name.length + 1).split(/[ ,]+/).includes(version)),
  );
}

/** The notices the site serves, beside its built files. */
export const NOTICES = 'apps/web/public/third-party-notices.txt';
/** VTracer's WebAssembly file, which the site serves as it is. */
export const VTRACER_WASM = 'node_modules/@visioncortex/vtracer/pkg/vtracer_wasm_bg.wasm';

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
  const notices = readFileSync(join(repo, NOTICES), 'utf8');
  const shipped = shippedPackages(lock, 'apps/web');
  const missing = missingNotices(shipped, notices);
  if (missing.length) {
    console.error(`The site ships code from these npm packages, and ${NOTICES} has no notice for them (a heading naming the package, then its license text):\n- ${missing.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`All ${checked} packages have allowed licenses, and the ${shipped.length} npm packages the site ships have notices.`);
  if (!existsSync(join(repo, VTRACER_WASM))) {
    console.log(`${VTRACER_WASM} isn't installed, so the Rust crates in it weren't checked: run npm ci first.`);
  } else {
    const crates = wasmCrates(readFileSync(join(repo, VTRACER_WASM)));
    const missingCrates = missingCrateNotices(crates, notices);
    if (missingCrates.length) {
      console.error(`VTracer's WebAssembly file holds these Rust crates, and ${NOTICES} has no notice for them:\n- ${missingCrates.map((c) => `${c.name} ${c.version}`).join('\n- ')}`);
      process.exit(1);
    }
    console.log(`The ${crates.length} Rust crates VTracer's WebAssembly file names have notices.`);
  }
}
