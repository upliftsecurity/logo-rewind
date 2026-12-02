// Rule check: root tag, first child, allowed elements, ids on shapes, no transforms on svg/g.
import fs from 'node:fs';
const sizes = { 'concept-a-lotus': [1074, 1088, '#010612'], 'concept-b-knot': [1088, 1031, '#020302'], 'concept-c-kansei': [1088, 875, '#faf8f9'] };
const allowed = new Set(['svg', 'path', 'circle', 'ellipse', 'rect', 'polygon', 'g', 'linearGradient', 'radialGradient', 'stop', 'clipPath']);
for (const [id, [W, H, bg]] of Object.entries(sizes)) for (const f of [`${id}.draft.svg`, `${id}.svg`]) {
  const s = fs.readFileSync(f, 'utf8');
  const errs = [];
  if (!s.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`)) errs.push('root');
  const tags = [...s.matchAll(/<([a-zA-Z]+)\b([^>]*)>/g)];
  if (!(tags[1][1] === 'rect' && tags[1][2].includes(`id="background" x="0" y="0" width="${W}" height="${H}" fill="${bg}"`))) errs.push('first child');
  for (const [, t, attrs] of tags) {
    if (!allowed.has(t)) errs.push('element ' + t);
    if (['path', 'circle', 'ellipse', 'rect', 'polygon'].includes(t) && !/\bid="/.test(attrs)) errs.push('no id on ' + t);
    if ((t === 'svg' || t === 'g') && /transform=/.test(attrs)) errs.push('transform on ' + t);
  }
  const ids = [...s.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  if (new Set(ids).size !== ids.length) errs.push('duplicate ids');
  const pts = [...s.matchAll(/\bd="([^"]+)"/g)].map((m) => (m[1].match(/-?\d*\.?\d+/g) || []).length / 2).reduce((a, b) => a + b, 0);
  console.log(f.padEnd(28), errs.length ? 'ERR ' + errs.join(', ') : 'ok', `| shapes ${tags.filter(([, t]) => ['path','circle','ellipse','rect','polygon'].includes(t)).length}, path coords ~${Math.round(pts)} pts`);
}
