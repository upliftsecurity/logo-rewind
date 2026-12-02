// Comparing two versions: side by side, or one over the other at an
// adjustable opacity or as differences only. Both are drawn on the opened
// image's frame through their source layers, so a cropped version sits where
// it came from.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { VersionId, VersionPicture } from '@logo-rewind/engine';
import type { CanvasRasterizer } from './canvas-rasterizer.ts';
import type { EngineClient } from './engine-client.ts';
import { compareFrame, drawOnFrame, frameLayerScale, pictureLayer, type Frame } from './picture.ts';
import type { History } from './protocol.ts';

export interface CompareViewProps {
  history: History;
  /** The two versions, earlier made first: the second is drawn over the first. */
  versions: readonly [VersionId, VersionId];
  engine: EngineClient;
  rasterizer: CanvasRasterizer;
  onClose: () => void;
}

/** Both versions drawn on the frame, each on a canvas of its own. */
interface Drawn {
  versions: readonly [VersionId, VersionId];
  frame: Frame;
  canvases: [HTMLCanvasElement, HTMLCanvasElement];
}

async function drawBoth(
  { history, versions, engine, rasterizer }: Omit<CompareViewProps, 'onClose'>,
): Promise<Drawn> {
  const pictures: VersionPicture[] = await Promise.all(versions.map((v) => engine.picture(history.timeline, v)));
  const frame = compareFrame(history.image, pictures);
  const canvases = await Promise.all(
    pictures.map(async (p) => {
      const canvas = document.createElement('canvas');
      drawOnFrame(canvas, p, await pictureLayer(p, rasterizer, frameLayerScale(p, frame)), frame);
      return canvas;
    }),
  );
  return { versions, frame, canvases: canvases as [HTMLCanvasElement, HTMLCanvasElement] };
}

function copy(to: HTMLCanvasElement | null, from: HTMLCanvasElement): CanvasRenderingContext2D | null {
  if (!to) return null;
  to.width = from.width;
  to.height = from.height;
  const ctx = to.getContext('2d');
  ctx?.drawImage(from, 0, 0);
  return ctx;
}

export function CompareView({ history, versions, engine, rasterizer, onClose }: CompareViewProps) {
  const [a, b] = versions;
  const label = (v: VersionId) => history.versions.find((x) => x.version === v)?.label ?? v;
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'side' | 'over'>('side');
  const [opacity, setOpacity] = useState(50);
  const [difference, setDifference] = useState(false);
  const first = useRef<HTMLCanvasElement>(null);
  const second = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    drawBoth({ history, versions: [a, b], engine, rasterizer }).then(
      (d) => live && setDrawn(d),
      (e: unknown) => live && setError(e instanceof Error ? e.message : 'These versions could not be drawn.'),
    );
    return () => {
      live = false;
    };
  }, [history.timeline, a, b]);

  const ready = drawn !== null && drawn.versions[0] === a && drawn.versions[1] === b;
  useLayoutEffect(() => {
    if (!ready) return;
    const [one, two] = drawn.canvases;
    if (mode === 'side') {
      copy(first.current, one);
      copy(second.current, two);
      return;
    }
    const ctx = copy(over.current, one);
    if (!ctx) return;
    ctx.globalAlpha = difference ? 1 : opacity / 100;
    ctx.globalCompositeOperation = difference ? 'difference' : 'source-over';
    ctx.drawImage(two, 0, 0);
  }, [drawn, ready, mode, opacity, difference]);

  const stage = (ref: typeof first, testid: string, caption: string) => (
    <figure class="compare-figure">
      <div class={history.image.transparent ? 'stage checkered' : 'stage'}>
        <canvas ref={ref} data-testid={testid} data-frame-width={history.image.width} data-frame-height={history.image.height} />
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );

  return (
    <section class="view compare-view" aria-label="Compare versions" data-testid="compare" data-ready={String(ready)} data-mode={mode}>
      <div class="compare-head">
        <h2>Comparing two versions</h2>
        <button type="button" data-testid="compare-close" onClick={onClose}>
          Stop comparing
        </button>
      </div>
      <p>Both are drawn on the opened image, so a cropped version sits where it came from.</p>
      <div class="compare-controls" role="group" aria-label="How to compare">
        <label>
          <input type="radio" name="compare-mode" checked={mode === 'side'} onChange={() => setMode('side')} /> Side by side
        </label>
        <label>
          <input type="radio" name="compare-mode" checked={mode === 'over'} onChange={() => setMode('over')} /> One over the other
        </label>
        {mode === 'over' && (
          <>
            <label>
              Opacity{' '}
              <input
                type="range"
                min={0}
                max={100}
                value={opacity}
                disabled={difference}
                data-testid="compare-opacity"
                onInput={(e) => setOpacity(Number(e.currentTarget.value))}
              />
            </label>
            <label>
              <input type="checkbox" checked={difference} data-testid="compare-difference" onChange={(e) => setDifference(e.currentTarget.checked)} /> Show
              differences
            </label>
          </>
        )}
      </div>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {mode === 'side' ? (
        <div class="compare-side">
          {stage(first, 'compare-first', label(a))}
          {stage(second, 'compare-second', label(b))}
        </div>
      ) : (
        stage(over, 'compare-over', `${label(b)} over ${label(a)}`)
      )}
    </section>
  );
}
