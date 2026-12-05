// Conflicts (upliftsecurity/logo-rewind#7): two suggestions conflict when
// both can't hold at once. Found as solving them together would find it,
// before fitting anything (SolveInput's checkOnly): every piece one line,
// circle or ellipse, directions, radii and centres tied without
// contradiction (with the symmetries' ties where there are both), a band's
// sides both straight or both round. Two symmetries conflict where they take
// a shape with different shapes, and two centrings where they move a shape
// two ways along one line. What only fitting shows, accepting says.
import type { CentredConstraint, Constraint, Point, SymmetryConstraint } from '../model/types.ts';
import type { ChainWork } from '../fit/work.ts';
import { SolveError, applyConstraints, isPieceConstraint } from '../fit/solve.ts';
import { applySymmetry } from '../fit/symmetry.ts';
import type { FitView, Suggestion } from './view.ts';

/**
 * Why a set of constraints can't hold on the fit, as solving would say it
 * before it fits anything, or null where nothing says so (see the top of this
 * file). The fit is left as it is.
 */
export function cannotHold(view: FitView, constraints: readonly Constraint[]): string | null {
  const onPieces = constraints.filter(isPieceConstraint);
  const syms = constraints.filter((c): c is SymmetryConstraint => c.kind === 'mirror' || c.kind === 'turn');
  const clash = symmetriesClash(syms) ?? centringClash(constraints.filter((c): c is CentredConstraint => c.kind === 'centred'));
  if (clash) return clash;
  try {
    const input = { constraints: [...syms, ...onPieces], fixedLabels: view.lettering, above: (u: number, l: number) => (view.order.get(u) ?? -1) > (view.order.get(l) ?? -1), checkOnly: true };
    // Symmetries read the boundaries they pair into a work of their own, from a copy of the fit's.
    if (syms.length && onPieces.length) applySymmetry(view.g, copyWork(view.work), view.features.map((f) => ({ ...f, line: f.line && { ...f.line }, circle: f.circle && { ...f.circle } })), view.smooth, view.m, input);
    else if (onPieces.length) applyConstraints(view.g, view.work, view.features, view.smooth, view.m, input);
  } catch (e) {
    if (e instanceof SolveError) return e.message;
    throw e;
  }
  return null;
}

/** A copy of the fit's work that solving may change: its samples, knots and pieces. */
function copyWork(work: readonly ChainWork[]): ChainWork[] {
  const pt = (p: Point) => ({ x: p.x, y: p.y });
  return work.map((cw) => ({
    ...cw,
    samples: cw.samples.map(pt),
    tol: cw.tol.slice(),
    fade: cw.fade.slice(),
    owner: cw.owner.slice(),
    ...(cw.held ? { held: cw.held.slice() } : {}),
    knots: cw.knots.map((k) => ({ ...k, pos: pt(k.pos), tangent: k.tangent && pt(k.tangent) })),
    pieces: cw.pieces.map((pc) => ({ ...pc, line: pc.line && { ...pc.line }, circle: pc.circle && { ...pc.circle }, ...(pc.ellipse ? { ellipse: { ...pc.ellipse } } : {}) })),
  }));
}

/** Why centrings can't hold together, as centreShapes would say it, or null: along one line, a shape moved by two, or moved by one and centred on by another, where neither lies inside the other. */
function centringClash(cons: CentredConstraint[]): string | null {
  const inside = (a: CentredConstraint, b: CentredConstraint) => a.axis === b.axis && [...a.shapes, ...a.onto].every((l) => b.shapes.includes(l));
  for (const a of cons) {
    for (const b of cons) {
      if (a === b || a.axis !== b.axis || inside(a, b) || inside(b, a)) continue;
      if (a.shapes.some((l) => b.shapes.includes(l) || b.onto.includes(l))) return 'These shapes can’t be centred two ways at once along one line.';
    }
  }
  return null;
}

/** Why symmetries can't hold together, as symmetryUnits would say it, or null: one takes a shape with shapes another doesn't take it with. */
function symmetriesClash(syms: SymmetryConstraint[]): string | null {
  const groupOf = new Map<number, string>();
  for (const c of syms) {
    for (const group of c.shapes.flat()) {
      const key = [...group].sort((a, b) => a - b).join(' ');
      for (const l of group) {
        if (groupOf.has(l) && groupOf.get(l) !== key) return `Two symmetries take shape ${l} with different shapes.`;
        groupOf.set(l, key);
      }
    }
  }
  return null;
}

/** Whether two suggestions may conflict: they change a shape in common. */
const share = (a: Suggestion, b: Suggestion) => a.shapes.some((l) => b.shapes.includes(l));

/** Each suggestion marked with those it conflicts with (both ways), by id: pairs that change a shape in common and can't hold together. */
export function markConflicts(view: FitView, found: Suggestion[]): Suggestion[] {
  const conflicts = new Map(found.map((s) => [s.id, new Set<string>()]));
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const [a, b] = [found[i]!, found[j]!];
      if (!share(a, b) || !cannotHold(view, [...a.constraints, ...b.constraints])) continue;
      conflicts.get(a.id)!.add(b.id);
      conflicts.get(b.id)!.add(a.id);
    }
  }
  return found.map((s) => ({ ...s, conflicts: [...conflicts.get(s.id)!].sort() }));
}
