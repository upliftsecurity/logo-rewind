// What a paint lets through.
import type { Gradient, LogoDocument, Paint } from './types.ts';

/** Whether a paint hides what lies under it everywhere it draws: a shared gradient's read from `doc`. */
export function paintIsOpaque(doc: LogoDocument, p: Paint | Gradient): boolean {
  if (p.kind === 'solid') return p.opacity >= 1;
  const gradient = p.kind === 'gradient' ? p.gradient : p.kind === 'shared' ? doc.gradients.find((g) => g.id === p.gradientId)?.gradient : p;
  return !!gradient && gradient.stops.every((st) => st.opacity >= 1);
}
