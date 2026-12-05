// The Suggestions panel's work in the engine's worker
// (upliftsecurity/logo-rewind#7): the suggestions found on a version and
// those it has accepted, and a preview of accepting one. Each is kept for as
// long as the timeline keeps the version's document, so going back to a
// version, or choosing a suggestion again, doesn't work it out again.
import {
  SolveError,
  documentToSvg,
  findSuggestions,
  formatPathData,
  geometryTransform,
  solveAndStack,
  transformGeometry,
  typedToPath,
  type FillRule,
  type Geometry,
  type LogoDocument,
  type Suggestion,
} from '@logo-rewind/engine';
import type { PreviewShape, SuggestionList, SuggestionPreview } from '../protocol.ts';
import { acceptedPart } from '../suggestions.ts';

/** A message about a request for suggestions, written for the visitor. */
export class SuggestionError extends Error {}

const lists = new WeakMap<LogoDocument, SuggestionList>();
const previews = new WeakMap<LogoDocument, Map<string, SuggestionPreview>>();

/** A version's suggestions: those found on it (findSuggestions) and those it has accepted. */
export function suggestionList(doc: LogoDocument): SuggestionList {
  let list = lists.get(doc);
  if (!list) {
    list = { found: findSuggestions(doc), accepted: doc.accepted ?? [] };
    lists.set(doc, list);
  }
  return list;
}

/** What accepting one of a version's open suggestions would make of it. */
export function suggestionPreview(doc: LogoDocument, id: string): SuggestionPreview {
  let kept = previews.get(doc);
  if (!kept) previews.set(doc, (kept = new Map()));
  let preview = kept.get(id);
  if (!preview) {
    preview = previewOf(doc, id);
    kept.set(id, preview);
  }
  return preview;
}

function previewOf(doc: LogoDocument, id: string): SuggestionPreview {
  const set = doc.accepted ?? [];
  if (set.some((a) => a.id === id)) throw new SuggestionError('That suggestion is accepted already.');
  const suggestion: Suggestion | undefined = suggestionList(doc).found.find((s) => s.id === id);
  if (!suggestion) throw new SuggestionError('That suggestion isn’t one of this version’s.');
  let solved: ReturnType<typeof solveAndStack>;
  try {
    solved = solveAndStack(doc, [...set, acceptedPart(suggestion)]);
  } catch (e) {
    if (e instanceof SolveError) return { suggestion: id, stops: e.message };
    throw e;
  }
  const shapes: PreviewShape[] = suggestion.shapes.flatMap((label) => {
    const now = solved.before.get(label);
    const after = solved.cut.shapes.find((s) => s.labelId === label)?.geometry;
    if (!now || !after) return [];
    const was = pathData(now);
    return [{ label, fillRule: was.fillRule, now: was.d, after: pathData(after).d }];
  });
  // As versionPicture draws a version's shapes.
  const svg = documentToSvg({ ...solved.stacked, layers: [], regions: [] });
  return { suggestion: id, shapes, svg };
}

/** An outline as SVG path data in logo coordinates, its own rotation applied, as versionPicture gives a shape's. */
function pathData(g: Geometry): { d: string; fillRule: FillRule } {
  const outline = g.kind === 'path' ? g : transformGeometry(typedToPath(g), geometryTransform(g));
  return outline.kind === 'path' ? { d: formatPathData(outline.contours), fillRule: outline.fillRule } : { d: '', fillRule: 'nonzero' };
}
