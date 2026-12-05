// Previewing a suggestion (upliftsecurity/logo-rewind#7): the shapes it
// changes, as they are now beside as accepting it would make them, each over
// the original image. Both are drawn on the opened image's frame, as
// comparing versions draws them: the original, then the logo within those
// shapes' visible outlines at an adjustable opacity, then the outlines.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Suggestion, VersionPicture } from '@logo-rewind/engine';
import type { CanvasRasterizer } from './canvas-rasterizer.ts';
import type { EngineClient } from './engine-client.ts';
import { compareFrame, drawOnFrame, frameLayerScale, pictureLayer, pixelCanvas, type Frame } from './picture.ts';
import type { History, PreviewShape, SuggestionPreview, TestPreview } from './protocol.ts';
import { ACCENT } from './shape-map.ts';

export interface PreviewViewProps {
  history: History;
  suggestion: Suggestion;
  engine: EngineClient;
  rasterizer: CanvasRasterizer;
  /** Whether Accept is offered: no request is out, and no suggestion it conflicts with is accepted. */
  canAccept: boolean;
  onAccept: () => void;
  onClose: () => void;
}

/** One side of the preview, on the frame: the logo within the shapes' outlines, and the outlines. */
interface Side {
  shapes: HTMLCanvasElement;
  outlines: Path2D;
}

interface Drawn {
  suggestion: string;
  frame: Frame;
  /** From logo coordinates to the frame's pixels. */
  matrix: [number, number, number, number, number, number];
  original: HTMLCanvasElement;
  now: Side;
  after: Side;
  shapes: PreviewShape[];
}

const FIXTURES = import.meta.env.MODE === 'fixtures';

function frameCanvas(frame: Frame): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  return canvas;
}

/** The original image on the frame, and each side's shapes and outlines; or why accepting the suggestion stops. */
async function drawPreview(history: History, suggestion: string, engine: EngineClient, rasterizer: CanvasRasterizer): Promise<Drawn | { stops: string }> {
  const opened = history.versions.find((v) => v.input === null)?.version ?? history.versions[0]!.version;
  const [original, preview]: [VersionPicture, SuggestionPreview] = await Promise.all([
    engine.picture(history.timeline, opened),
    engine.preview(history.timeline, history.current, suggestion),
  ]);
  if ('stops' in preview) return { stops: preview.stops };
  const current = history.picture;
  if (current.content.kind !== 'shapes') throw new Error('Only a version with shapes has suggestions.');
  const frame = compareFrame(history.image, [original, current]);
  const base = frameCanvas(frame);
  drawOnFrame(base, original, await pictureLayer(original, rasterizer, frameLayerScale(original, frame)), frame);
  const k = frameLayerScale(current, frame);
  const p = current.placement ?? [1, 0, 0, 1, 0, 0];
  const s = frame.scale;
  const matrix: Drawn['matrix'] = [s * p[0], s * p[1], s * p[2], s * p[3], s * p[4], s * p[5]];
  const toFrame = new DOMMatrix(matrix);
  const width = Math.max(1, Math.round(current.width * k));
  const height = Math.max(1, Math.round(current.height * k));
  const side = async (svg: string, which: 'now' | 'after'): Promise<Side> => {
    const logo = pixelCanvas(await rasterizer.rasterize(svg, width, height));
    const outlines = new Path2D();
    const mask = frameCanvas(frame);
    const m = mask.getContext('2d')!;
    for (const shape of preview.shapes) {
      const path = new Path2D();
      path.addPath(new Path2D(shape[which]), toFrame);
      m.fill(path, shape.fillRule);
      outlines.addPath(path);
    }
    const shapes = frameCanvas(frame);
    const ctx = shapes.getContext('2d')!;
    ctx.setTransform(toFrame);
    ctx.drawImage(logo, 0, 0, current.width, current.height);
    ctx.resetTransform();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    return { shapes, outlines };
  };
  const [now, after] = await Promise.all([side(current.content.svg, 'now'), side(preview.svg, 'after')]);
  return { suggestion, frame, matrix, original: base, now, after, shapes: preview.shapes };
}

/** Draws one side on a canvas: the original, the shapes at `opacity` (0 to 1), and their outlines, 2 CSS px wide on a white edge. */
function drawSide(canvas: HTMLCanvasElement | null, drawn: Drawn, side: Side, opacity: number): void {
  if (!canvas) return;
  canvas.width = drawn.frame.width;
  canvas.height = drawn.frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(drawn.original, 0, 0);
  ctx.globalAlpha = opacity;
  ctx.drawImage(side.shapes, 0, 0);
  ctx.globalAlpha = 1;
  // Canvas pixels per CSS pixel, as the canvas is shown.
  const px = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 4 * px;
  ctx.stroke(side.outlines);
  ctx.strokeStyle = `rgb(${ACCENT.join(' ')})`;
  ctx.lineWidth = 2 * px;
  ctx.stroke(side.outlines);
}

export function PreviewView({ history, suggestion, engine, rasterizer, canAccept, onAccept, onClose }: PreviewViewProps) {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [stops, setStops] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(50);
  const now = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const id = suggestion.id;

  useEffect(() => {
    let live = true;
    setDrawn(null);
    setStops(null);
    setError(null);
    drawPreview(history, id, engine, rasterizer).then(
      (d) => {
        if (!live) return;
        if ('stops' in d) setStops(d.stops);
        else setDrawn(d);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : 'This suggestion could not be previewed.'),
    );
    return () => {
      live = false;
    };
  }, [history.timeline, history.current, id]);

  const ready = drawn !== null && drawn.suggestion === id;
  useLayoutEffect(() => {
    if (!ready) return;
    drawSide(now.current, drawn, drawn.now, opacity / 100);
    drawSide(after.current, drawn, drawn.after, opacity / 100);
    if (FIXTURES) (window as unknown as { testPreview?: TestPreview }).testPreview = { suggestion: id, matrix: drawn.matrix, shapes: drawn.shapes };
  }, [drawn, ready, opacity]);

  const figure = (ref: typeof now, testid: string, caption: string) => (
    <figure class="compare-figure">
      <div class={history.image.transparent ? 'stage checkered' : 'stage'}>
        <canvas ref={ref} data-testid={testid} data-matrix={ready ? drawn.matrix.join(' ') : undefined} />
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );

  return (
    <section
      class="view compare-view preview-view"
      aria-label="Preview"
      data-testid="preview"
      data-suggestion={id}
      data-state={ready ? 'ready' : stops !== null ? 'stops' : error !== null ? 'error' : 'working'}
    >
      <div class="compare-head">
        <h2>Previewing a suggestion</h2>
        <div class="preview-buttons">
          <button type="button" data-testid="preview-accept" disabled={!canAccept || stops !== null} onClick={onAccept}>
            Accept
          </button>
          <button type="button" data-testid="preview-close" onClick={onClose}>
            Stop previewing
          </button>
        </div>
      </div>
      <p data-testid="preview-description">{suggestion.description}</p>
      {!ready && stops === null && error === null && (
        <p class="hint" role="status" data-testid="preview-working">
          Working out what accepting it would make…
        </p>
      )}
      {stops !== null && (
        <p class="error" role="alert" data-testid="preview-stops">
          It can’t be accepted: {stops}
        </p>
      )}
      {error !== null && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {ready && (
        <>
          <p class="hint">Each side is drawn over the original image, with the shapes it changes outlined.</p>
          <div class="compare-controls">
            <label>
              Opacity of the shapes{' '}
              <input type="range" min={0} max={100} value={opacity} data-testid="preview-opacity" onInput={(e) => setOpacity(Number(e.currentTarget.value))} />
            </label>
          </div>
        </>
      )}
      {/* Only once drawn: until then, or where accepting stops, there is nothing to show. */}
      {ready && (
        <div class="compare-side">
          {figure(now, 'preview-now', 'Now')}
          {figure(after, 'preview-after', 'If accepted')}
        </div>
      )}
    </section>
  );
}
