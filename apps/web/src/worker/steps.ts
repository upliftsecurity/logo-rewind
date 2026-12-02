// The step kinds the engine's worker runs. Each phase registers its kinds
// here; the test steps come in only in the dev server and the fixtures build.
import { StepRegistry } from '@logo-rewind/engine';
import { TEST_STEPS } from 'virtual:test-steps';

export function createRegistry(): StepRegistry {
  const registry = new StepRegistry();
  for (const kind of TEST_STEPS) registry.register(kind);
  return registry;
}
