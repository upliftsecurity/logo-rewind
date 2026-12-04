// Specks: pieces of a shape, and holes in one, too small to draw. Tracing
// leaves them out (VTracer's speckle filter), and so does fitting.

/**
 * The label map with every piece of at most `speck` pixels (4-connected, of
 * any label, the background's included) given to the label it borders most.
 * A shape's largest piece always stays, so no shape is lost.
 */
export function withoutSpecks(data: ArrayLike<number>, w: number, h: number, speck: number): Uint16Array {
  const out = Uint16Array.from(data as ArrayLike<number>);
  const comp = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const labelOf: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (comp[i] !== -1) continue;
    const id = sizes.length;
    const l = out[i]!;
    let n = 0;
    comp[i] = id;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      n++;
      const x = p % w;
      const y = (p - x) / w;
      // Its four neighbours of the same label not yet in a piece (written out: this runs for every pixel).
      if (x > 0 && comp[p - 1] === -1 && out[p - 1] === l) {
        comp[p - 1] = id;
        stack.push(p - 1);
      }
      if (x < w - 1 && comp[p + 1] === -1 && out[p + 1] === l) {
        comp[p + 1] = id;
        stack.push(p + 1);
      }
      if (y > 0 && comp[p - w] === -1 && out[p - w] === l) {
        comp[p - w] = id;
        stack.push(p - w);
      }
      if (y < h - 1 && comp[p + w] === -1 && out[p + w] === l) {
        comp[p + w] = id;
        stack.push(p + w);
      }
    }
    sizes.push(n);
    labelOf.push(l);
  }
  // Each label's largest piece stays.
  const largest = new Map<number, number>();
  sizes.forEach((n, id) => {
    const l = labelOf[id]!;
    const best = largest.get(l);
    if (best === undefined || n > sizes[best]!) largest.set(l, id);
  });
  const small = new Uint8Array(sizes.length);
  sizes.forEach((n, id) => {
    if (n <= speck && largest.get(labelOf[id]!) !== id) small[id] = 1;
  });
  // Neighbouring labels of each small piece, counted along its edge.
  const counts = new Map<number, Map<number, number>>();
  for (let p = 0; p < w * h; p++) {
    const id = comp[p]!;
    if (!small[id]) continue;
    const x = p % w;
    const y = (p - x) / w;
    const look = (q: number) => {
      if (comp[q] === id) return;
      const m = counts.get(id) ?? new Map<number, number>();
      m.set(out[q]!, (m.get(out[q]!) ?? 0) + 1);
      counts.set(id, m);
    };
    if (x > 0) look(p - 1);
    if (x < w - 1) look(p + 1);
    if (y > 0) look(p - w);
    if (y < h - 1) look(p + w);
  }
  const to = new Map<number, number>();
  for (const [id, m] of counts) {
    let best = -1;
    let n = -1;
    for (const [l, c] of m) if (c > n) [best, n] = [l, c];
    to.set(id, best);
  }
  for (let p = 0; p < w * h; p++) {
    const t = to.get(comp[p]!);
    if (t !== undefined) out[p] = t;
  }
  return out;
}
