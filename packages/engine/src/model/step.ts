import type { LogoDocument, VersionId } from './types.ts';

/** A value that survives JSON.stringify / JSON.parse unchanged. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/**
 * One step on the timeline: what ran (`kind` and its `params`), on which
 * version, and the version it produced. A step with input null starts a
 * timeline (opening an image). Params are plain JSON, so a timeline can be
 * saved, replayed, and branched from any step.
 */
export interface Step<P extends JsonValue = JsonValue> {
  kind: string;
  params: P;
  input: VersionId | null;
  output: VersionId;
}

/**
 * How to run one kind of step. `run` must not change its input: it reuses the
 * pixel arrays it leaves unchanged and puts any it changes in new arrays (see
 * docs/DOCUMENT-MODEL.md, "Steps and versions").
 */
export interface StepKind<P extends JsonValue = JsonValue> {
  kind: string;
  run(input: LogoDocument, params: P): LogoDocument;
  /**
   * A short line for the timeline, such as "Merged shapes 3 and 4", made once
   * the step has run, so it can use the params, the version made, or both.
   */
  label?(params: P, output: LogoDocument): string;
}

/** A label made from a kind's name, for a kind that gives none: "merge-shapes" is "Merge shapes". */
export function labelFromKind(kind: string): string {
  const words = kind.replace(/[-_.]+/g, ' ').trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : kind;
}

/** The step kinds a timeline can replay, by name. */
export class StepRegistry {
  private readonly kinds = new Map<string, StepKind<JsonValue>>();

  register<P extends JsonValue>(kind: StepKind<P>): this {
    if (this.kinds.has(kind.kind)) throw new Error(`Step kind "${kind.kind}" is already registered`);
    this.kinds.set(kind.kind, kind as unknown as StepKind<JsonValue>);
    return this;
  }

  has(kind: string): boolean {
    return this.kinds.has(kind);
  }

  /**
   * Runs a step on `input`, which may be any version: running from an older
   * version is how a timeline branches. Returns the step and its output, which
   * carries the new version id.
   */
  apply<P extends JsonValue>(
    kind: string,
    params: P,
    input: LogoDocument,
    output: VersionId,
  ): { step: Step<P>; document: LogoDocument } {
    const document = this.run(kind, params, input, output);
    return { step: { kind, params: structuredJson(params), input: input.version, output }, document };
  }

  /**
   * The timeline's label for a step that has run: its kind's own label, or
   * one made from the kind's name when the kind gives none or isn't
   * registered.
   */
  label(kind: string, params: JsonValue, output: LogoDocument): string {
    const k = this.kinds.get(kind);
    return k?.label ? k.label(params, output) : labelFromKind(kind);
  }

  /** Runs a recorded step again on its input version, producing its output version. */
  replay(step: Step, input: LogoDocument): LogoDocument {
    if (step.input !== input.version) {
      throw new Error(`Step "${step.kind}" runs on version ${step.input ?? 'none'}, not ${input.version}`);
    }
    return this.run(step.kind, step.params, input, step.output);
  }

  private run(kind: string, params: JsonValue, input: LogoDocument, output: VersionId): LogoDocument {
    const k = this.kinds.get(kind);
    if (!k) throw new Error(`Unknown step kind "${kind}"`);
    if (output === input.version) throw new Error('A step must produce a new version id');
    return { ...k.run(input, params), version: output };
  }
}

/** A deep copy through JSON, so a recorded step can't be changed through the caller's object. */
function structuredJson<P extends JsonValue>(params: P): P {
  return JSON.parse(JSON.stringify(params)) as P;
}
