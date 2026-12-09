// Finding suggestions (upliftsecurity/logo-rewind#7): the fixes a designer
// would make to a fitted logo, each offered for the user to accept or skip.
// They are found on the fit as phase 4 makes it from the shape-label map
// alone (fit/fit.ts), the fit solving starts from, so they don't depend on
// which suggestions are accepted: on its boundaries, at the 1024 scale, and on
// the bands and gaps between them, leaving out stretches where a shape fades
// into the background and every boundary of lettering. Each names the pieces
// it holds as solving names them (PieceRef), says which shapes it changes and
// how far off they are, and is marked with the suggestions it conflicts with.
// Mirrored paint is found from the fit's symmetries, on the paint as it was
// before any mirrored paint accepted (paint.ts).
import type { EdgesLayer, LogoDocument } from '../model/types.ts';
import { fitOutlines } from '../fit/fit.ts';
import { originalEdges } from '../fit/original.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { tracedLabels } from '../trace/trace.ts';
import { boxOf, solveInput } from './accept.ts';
import { cannotHold, markConflicts } from './conflicts.ts';
import { findLines } from './lines.ts';
import { findPaint, type PaintBoxes } from './paint.ts';
import { findCentredIn, findCentring, findMissingGaps } from './placement.ts';
import { findRound } from './round.ts';
import { bandsOf, cornersOf, findCorners, findWidths, type FoundBand } from './sizes.ts';
import { findSymmetry, symmetriesOf } from './symmetry.ts';
import { fitView, roundShapes, type FitView, type Found, type FoundPiece, type Suggestion, type SuggestionKind } from './view.ts';

export { FIND, type Suggestion, type SuggestionKind } from './view.ts';

/** The order the Suggestions panel lists the kinds in. */
const KINDS: SuggestionKind[] = ['symmetry', 'sizes', 'lines', 'round', 'placement', 'missing-gap', 'paint'];

/** The boxes of a document's visible outlines, as solving it with its own set draws them (accept.ts), and of its glows. */
function visibleBoxes(doc: LogoDocument): PaintBoxes {
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const { cut } = fitOutlines(tracedLabels(doc)!, edges, undefined, undefined, { solve: solveInput(doc), original: originalEdges(doc) });
  return {
    shape: (l) => boxOf(cut.get(l) ?? doc.shapes.find((s) => s.labelId === l)!.geometry),
    glow: (i) => boxOf(doc.glows![i]!.geometry),
  };
}

/**
 * The suggestions for a document: found on the fit of its shape-label map
 * (see the top of this file), each with a stable id and the suggestions it
 * conflicts with, symmetries first. A suggestion solving would refuse on its
 * own isn't offered. None for a document not yet separated, traced and fitted.
 */
export function findSuggestions(doc: LogoDocument): Suggestion[] {
  const view = fitView(doc);
  if (!view) return [];
  const all = bandsOf(view);
  // Missing gaps first: the edges between the shapes one parts go, so no other suggestion holds them.
  const gaps = findMissingGaps(view, all);
  const parted = new Set(gaps.flatMap((g) => g.constraints.flatMap((c) => (c.kind === 'missing-gap' ? [`${Math.min(c.front, c.behind)}:${Math.max(c.front, c.behind)}`] : []))));
  const kept = (p: FoundPiece) => !parted.has(p.labels.join(':'));
  const rest: FitView = { ...view, pieces: view.pieces.filter(kept) };
  // The two edges a missing gap names hold its gaps one width: no band or gap holds them too.
  const named = gaps.flatMap((g) => g.constraints.flatMap((c) => (c.kind === 'missing-gap' ? c.pieces : [])));
  const gapEdge = (p: FoundPiece) => named.some((r) => r.labels.join(':') === p.labels.join(':') && p.pts.some((q) => Math.hypot(q.x - r.at.x, q.y - r.at.y) <= 1.5));
  const bands = all.filter((b) => kept(b.a) && kept(b.b) && !gapEdge(b.a) && !gapEdge(b.b));
  const corners = cornersOf(rest);
  // Bands and gaps of one width, but those a suggestion making their sides arcs or an ellipse holds itself.
  const widths = (held: ReadonlySet<FoundBand>) => findWidths(rest, bands.filter((b) => !held.has(b)));
  // A side made an ellipse keeps every band it is a side of, a missing gap's edge too.
  const round = findRound(rest, new Set(corners.map((c) => c.p)), bands, widths, all.filter((b) => kept(b.a) && kept(b.b)));
  const syms = symmetriesOf(view);
  const found: Found[] = [
    ...findSymmetry(view, syms),
    ...findCorners(corners),
    ...widths(round.held).map((w) => w.found),
    ...findLines(rest),
    ...round.found,
    ...findCentring(rest, roundShapes(rest), round.circles),
    ...findCentredIn(rest, roundShapes(rest)),
    ...gaps,
    ...findPaint(doc, tracedLabels(doc)!, syms, () => visibleBoxes(doc)),
  ].filter((f) => !cannotHold(view, f.constraints));
  // Ids from what each holds, so they stay as they are when others are accepted; a repeat numbered.
  const seen = new Map<string, number>();
  const suggestions = found
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
    .map(({ key, ...f }) => {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { ...f, id: n > 1 ? `${key}-${n}` : key, conflicts: [] };
    });
  return markConflicts(view, suggestions);
}
