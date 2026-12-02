#!/usr/bin/env node
// Fails when the engine imports anything outside itself: app code, another
// package of this repo, Node's own modules, or a package it doesn't declare.
// Typechecking backs this up (the engine's tsconfig has rootDir src, no DOM
// library and no Node types); this check also covers what types can't see,
// such as require() and dynamic imports.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;

function sourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (SOURCE.test(name) && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

/** Comments removed, so commented-out imports don't count (strings are left alone). */
function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/(?!\/ ?<reference).*$/gm, '$1');
}

const PATTERNS = [
  /\b(?:import|export)\s+(?:type\s+)?[^'";]*?\bfrom\s*(['"])([^'"]+)\1/g,
  /\bimport\s*(['"])([^'"]+)\1/g,
  /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
];

/** Each import specifier in the code, with the problems it can't hide. */
export function importsOf(code) {
  const clean = stripComments(code);
  const specs = [];
  for (const re of PATTERNS) for (const m of clean.matchAll(re)) specs.push(m[2]);
  const problems = [];
  if (/\brequire\s*\(/.test(clean)) problems.push('uses require()');
  if (/\bimport\s*\(\s*[^'"\s)]/.test(clean)) problems.push('uses a dynamic import that is not a plain string');
  if (/^\s*\/\/\/\s*<reference\b/m.test(code)) problems.push('uses a /// <reference> directive');
  return { specs, problems };
}

function packageName(spec) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

/**
 * Every import in `srcDir` that leaves it or names a package outside
 * `allowedPackages`. Returns messages; empty when the engine is clean.
 */
export function findViolations(srcDir, allowedPackages) {
  const root = resolve(srcDir);
  const violations = [];
  for (const file of sourceFiles(root)) {
    const rel = relative(process.cwd(), file);
    const { specs, problems } = importsOf(readFileSync(file, 'utf8'));
    for (const p of problems) violations.push(`${rel}: ${p}`);
    for (const spec of specs) {
      if (spec.startsWith('.')) {
        const target = resolve(dirname(file), spec);
        if (target !== root && !target.startsWith(root + sep)) {
          violations.push(`${rel}: imports "${spec}", which is outside the engine`);
        }
      } else if (spec.startsWith('/') || /^[A-Za-z]:/.test(spec)) {
        violations.push(`${rel}: imports the absolute path "${spec}"`);
      } else if (spec.startsWith('node:')) {
        violations.push(`${rel}: imports Node's "${spec}"; the engine must run without Node`);
      } else if (!allowedPackages.includes(packageName(spec))) {
        violations.push(`${rel}: imports "${spec}", which is not one of the engine's dependencies (${allowedPackages.join(', ') || 'none'})`);
      }
    }
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(readFileSync(join(repo, 'packages/engine/package.json'), 'utf8'));
  const allowed = Object.keys(pkg.dependencies ?? {});
  const violations = findViolations(join(repo, 'packages/engine/src'), allowed);
  if (violations.length) {
    console.error(`The engine may import only its own files and its dependencies:\n- ${violations.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`Engine imports are clean (dependencies allowed: ${allowed.join(', ') || 'none'}).`);
}
