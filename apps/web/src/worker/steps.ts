// The step kinds the engine's worker runs. Each phase registers its kinds
// here; the test steps come in only in the dev server and the fixtures build.
import { StepRegistry, mergeShapesStep, separateStep, splitShapeStep } from '@logo-rewind/engine';
import { TEST_STEPS } from 'virtual:test-steps';

export function createRegistry(): StepRegistry {
  // Separation, and the corrections to it the user makes on the shape map.
  const registry = new StepRegistry().register(separateStep).register(mergeShapesStep).register(splitShapeStep);
  for (const kind of TEST_STEPS) registry.register(kind);
  return registry;
}
