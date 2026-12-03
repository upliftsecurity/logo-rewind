// The order and indentation of versions in the history panel. Each version
// is followed by the branches that start from it, indented one step, and
// then by the first version made from it, at its own depth, so a line of
// steps reads straight down and every branch sits under where it starts.
import type { VersionId } from '@logo-rewind/engine';
import type { VersionInfo } from './protocol.ts';

export interface HistoryRow extends VersionInfo {
  depth: number;
  /** Whether this version starts a branch: it isn't the first made from its parent. */
  branch: boolean;
}

export function historyRows(versions: readonly VersionInfo[]): HistoryRow[] {
  const children = new Map<VersionId | null, VersionInfo[]>();
  for (const v of versions) children.set(v.input, [...(children.get(v.input) ?? []), v]);
  const rows: HistoryRow[] = [];
  // Depth first, without recursion: a timeline can be thousands of versions long.
  const stack: HistoryRow[] = (children.get(null) ?? []).map((v) => ({ ...v, depth: 0, branch: false })).reverse();
  while (stack.length > 0) {
    const row = stack.pop()!;
    rows.push(row);
    const [first, ...branches] = children.get(row.version) ?? [];
    const next = branches.map((v) => ({ ...v, depth: row.depth + 1, branch: true }));
    if (first) next.push({ ...first, depth: row.depth, branch: false });
    stack.push(...next.reverse());
  }
  return rows;
}

/** Whether a step of this kind made the version or any version it was made from. */
export function madeBy(versions: readonly VersionInfo[], version: VersionId, kind: string): boolean {
  const byId = new Map(versions.map((v) => [v.version, v]));
  // Each version's input was made before it, so the walk ends.
  for (let v = byId.get(version); v; v = v.input === null ? undefined : byId.get(v.input)) if (v.kind === kind) return true;
  return false;
}
