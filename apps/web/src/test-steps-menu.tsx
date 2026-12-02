// A menu for the test steps (src/worker/test-steps.ts), shown in the dev
// server and the fixtures build only, where the worker registers them.
import type { JsonValue } from '@logo-rewind/engine';
import type { History } from './protocol.ts';

export interface TestStepsMenuProps {
  history: History;
  onRun: (kind: string, params: JsonValue) => void;
}

export function TestStepsMenu({ history, onRun }: TestStepsMenuProps) {
  const { width, height } = history.picture;
  // Keep the middle 80% of the logo, twice the size.
  const crop = {
    x: Math.round(width * 0.1),
    y: Math.round(height * 0.1),
    width: Math.round(width * 0.8),
    height: Math.round(height * 0.8),
    scale: 2,
  };
  return (
    <div class="test-steps" data-testid="test-steps">
      <label>
        Test step:{' '}
        <select
          data-testid="test-step"
          onChange={(e) => {
            const kind = e.currentTarget.value;
            e.currentTarget.value = '';
            if (kind === 'test-crop') onRun(kind, crop);
            else if (kind) onRun(kind, {});
          }}
        >
          <option value="">Choose…</option>
          <option value="test-crop">Crop to the middle, twice the size</option>
          <option value="test-labels">Make a shape map from the image</option>
        </select>
      </label>
      <label class="button">
        Test shapes from an SVG
        <input
          type="file"
          accept=".svg,image/svg+xml"
          data-testid="test-shapes-input"
          onChange={async (e) => {
            const input = e.currentTarget;
            const file = input.files?.[0];
            input.value = '';
            if (file) onRun('test-shapes', { svg: await file.text() });
          }}
        />
      </label>
    </div>
  );
}
