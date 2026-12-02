import type { Matrix } from '../model/types.ts';
import { IDENTITY, multiply, rotation, scaling, translation } from '../model/matrix.ts';
import { formatNumber } from './path-data.ts';

/** Parses an SVG transform list (matrix, translate, scale, rotate, skewX, skewY). */
export function parseTransform(text: string): Matrix {
  // A single function is returned as written, so matrix(...) reads back exactly.
  let m: Matrix | null = null;
  const re = /\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)\s*,?/gy;
  let match: RegExpExecArray | null;
  let consumed = 0;
  while ((match = re.exec(text))) {
    consumed = re.lastIndex;
    const name = match[1]!;
    const args = match[2]!
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (args.some((a) => !Number.isFinite(a))) throw new Error(`Bad transform arguments in "${match[0].trim()}"`);
    let t: Matrix;
    switch (name) {
      case 'matrix':
        if (args.length !== 6) throw new Error('matrix() needs 6 numbers');
        t = args as Matrix;
        break;
      case 'translate':
        t = translation(args[0] ?? 0, args[1] ?? 0);
        break;
      case 'scale':
        t = scaling(args[0] ?? 1, args[1] ?? args[0] ?? 1);
        break;
      case 'rotate':
        t = rotation(args[0] ?? 0, args[1] ?? 0, args[2] ?? 0);
        break;
      case 'skewX':
        t = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      default:
        t = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = m ? multiply(m, t) : t;
  }
  if (text.slice(consumed).trim() !== '') throw new Error(`Unrecognised transform "${text}"`);
  return m ?? IDENTITY;
}

export function formatMatrix(m: Matrix): string {
  return `matrix(${m.map(formatNumber).join(' ')})`;
}
