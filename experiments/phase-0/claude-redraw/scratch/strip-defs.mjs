// Remove <defs> wrappers (gradients/clipPaths stay as plain children) and check the render is unchanged.
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
for (const f of process.argv.slice(2)) {
  const before = fs.readFileSync(f, 'utf8');
  const after = before.replace(/\n?\s*<defs>/g, '').replace(/\n?\s*<\/defs>/g, '');
  const r = (s) => new Resvg(s).render().pixels;
  const a = r(before), b = r(after);
  let diff = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  fs.writeFileSync(f, after);
  console.log(f, 'changed bytes in render:', diff, 'defs left:', (after.match(/defs/g) || []).length);
}
