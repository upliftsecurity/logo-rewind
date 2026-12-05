// The step kinds the engine's worker runs. Each phase registers its kinds
// here; the test steps come in only in the dev server and the fixtures build.
import {
  StepRegistry,
  acceptSuggestionStep,
  fitStep,
  flagLetteringStep,
  mergeShapesStep,
  paintGradientStep,
  paintSolidStep,
  repaintStep,
  revertSuggestionStep,
  separateStep,
  setFlatColorStep,
  splitShapeStep,
  traceStep,
  unflagLetteringStep,
} from '@logo-rewind/engine';
import { TEST_STEPS } from 'virtual:test-steps';
import { TracerLoader } from './tracer.ts';

/** VTracer, for the trace step: loaded by `prepareStep` before the first trace. */
const vtracer = new TracerLoader();

export function createRegistry(): StepRegistry {
  // Separation, the corrections to it the user makes on the shape map, tracing its shapes,
  // fitting their outlines, flagging lettering by hand, repainting the shapes,
  // painting them by hand, and accepting and reverting suggestions.
  const registry = new StepRegistry()
    .register(separateStep)
    .register(mergeShapesStep)
    .register(splitShapeStep)
    .register(traceStep(vtracer.tracer))
    .register(fitStep)
    .register(flagLetteringStep)
    .register(unflagLetteringStep)
    .register(repaintStep)
    .register(paintSolidStep)
    .register(paintGradientStep)
    .register(setFlatColorStep)
    .register(acceptSuggestionStep)
    .register(revertSuggestionStep);
  for (const kind of TEST_STEPS) registry.register(kind);
  return registry;
}

/** Gets ready to run a step of this kind: tracing loads VTracer first. `base` is the page's address. */
export async function prepareStep(kind: string, base: string): Promise<void> {
  if (kind === 'trace') await vtracer.load(base);
}
