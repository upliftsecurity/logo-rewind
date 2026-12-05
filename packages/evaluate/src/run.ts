// v1 with no help (#11, "What is scored"): the image opened as the app opens
// it, then Separate, Trace, Fit and Repaint, each the step the app runs, with
// no corrections and no suggestions accepted.
import {
  StepRegistry,
  createDocument,
  fitStep,
  prepareImage,
  repaintStep,
  separateStep,
  traceStep,
  type LogoDocument,
  type RgbaImage,
  type Tracer,
} from '@logo-rewind/engine';

/** The steps v1 runs, in order. */
export const V1_STEPS = ['separate', 'trace', 'fit', 'repaint'] as const;
export type V1Step = (typeof V1_STEPS)[number];

export interface V1Run {
  opened: LogoDocument;
  /** The document after each step. */
  after: Record<V1Step, LogoDocument>;
  /** How long each step took, ms. */
  ms: Record<V1Step, number>;
}

/** Runs v1 on an image as the app does, keeping the document after each step. */
export function runV1(image: RgbaImage, id: string, tracer: Tracer): V1Run {
  const registry = new StepRegistry().register(separateStep).register(traceStep(tracer)).register(fitStep).register(repaintStep);
  const opened = createDocument(prepareImage(image).image, `${id}-opened`);
  const after = {} as Record<V1Step, LogoDocument>;
  const ms = {} as Record<V1Step, number>;
  let doc = opened;
  for (const kind of V1_STEPS) {
    const t0 = performance.now();
    doc = registry.apply(kind, {}, doc, `${id}-${kind}`).document;
    ms[kind] = performance.now() - t0;
    after[kind] = doc;
  }
  return { opened, after, ms };
}
