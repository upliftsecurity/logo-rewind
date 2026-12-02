import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { JsonValue, RgbaImage } from '@logo-rewind/engine';
import { CanvasRasterizer } from './canvas-rasterizer.ts';
import { EngineClient } from './engine-client.ts';
import type { TestLogo } from './fixtures.ts';
import { HistoryPanel } from './history-panel.tsx';
import { detectPlatform, historyKey, inTextField } from './keys.ts';
import { drawPicture, pictureLayer } from './picture.ts';
import type { History, ImageFormat, ImageInfo } from './protocol.ts';
import { TestStepsMenu } from './test-steps-menu.tsx';

/** The test logos and test steps are offered in development and the fixtures build, never in production (see vite.config.ts). */
const SHOW_TEST_TOOLS = import.meta.env.DEV || import.meta.env.MODE === 'fixtures';
const ACCEPT = 'image/png,image/jpeg,image/webp';
const FORMAT_NAMES: Record<ImageFormat, string> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' };

const engine = new EngineClient({
  // The browser tests' switch for storage that won't open: the fixtures build only.
  failStorage: import.meta.env.MODE === 'fixtures' && new URLSearchParams(location.search).get('storage') === 'off',
});
const rasterizer = new CanvasRasterizer();
const platform = detectPlatform(navigator as Navigator & { userAgentData?: { platform?: string } });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function draw(canvas: HTMLCanvasElement | null, image: RgbaImage) {
  if (!canvas) return;
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
}

export function App() {
  const [history, setHistory] = useState<History | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [testLogos, setTestLogos] = useState<TestLogo[]>([]);
  // The latest history, for the keyboard listener; how many requests are out.
  const latest = useRef<History | null>(null);
  latest.current = history;
  const out = useRef(0);

  useEffect(() => {
    if (SHOW_TEST_TOOLS) void import('virtual:test-logos').then((m) => setTestLogos(m.TEST_LOGOS));
  }, []);

  /** Sends a request to the engine, saying `status` (if any) until every request is answered, and shows the history it gives back. */
  async function act(status: string, request: () => Promise<History | null>) {
    out.current++;
    if (status) setBusy(status);
    setError(null);
    try {
      const h = await request();
      if (h) setHistory(h);
    } catch (e) {
      setError(message(e));
    } finally {
      if (--out.current === 0) setBusy(null);
    }
  }

  const openBytes = (name: string, bytes: () => Promise<ArrayBuffer>) => act('Opening…', async () => engine.open(name, await bytes()));
  const openFile = (file: File) => openBytes(file.name || 'Pasted image', () => file.arrayBuffer());
  const move = (to: 'back' | 'forward') => {
    const h = latest.current;
    if (h) void act('', () => engine[to](h.timeline));
  };

  // Layout effects run as the page is updated, not a frame later, so the
  // listeners are there as soon as the page loads; and the last logo is asked
  // for before anything the visitor opens.
  useLayoutEffect(() => {
    engine.onSaving = (timeline, saving) => setHistory((h) => (h?.timeline === timeline ? { ...h, saving } : h));
    void act('', () => engine.resume());
  }, []);

  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !latest.current || inTextField(e.target)) return;
      const to = historyKey(e, platform);
      if (!to) return;
      e.preventDefault();
      move(to);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useLayoutEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0];
      if (!file) return;
      e.preventDefault();
      void openFile(file);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  return (
    <>
      <header>
        <h1>Logo Rewind</h1>
        <p>Open a logo image to start. It stays on your computer: nothing is uploaded.</p>
      </header>
      <main>
        <section
          class={dragging ? 'drop dragging' : 'drop'}
          data-testid="drop-zone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer?.files[0];
            if (file) void openFile(file);
          }}
        >
          <p>Drop a PNG, JPEG or WebP image here, or paste one.</p>
          <label class="button">
            Choose an image
            <input
              type="file"
              accept={ACCEPT}
              data-testid="file-input"
              onChange={(e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                input.value = '';
                if (file) void openFile(file);
              }}
            />
          </label>
          {testLogos.length > 0 && (
            <label class="test-logos">
              Or a test logo:{' '}
              <select
                data-testid="test-logo"
                onChange={(e) => {
                  const logo = testLogos.find((l) => l.id === e.currentTarget.value);
                  e.currentTarget.value = '';
                  if (logo) void openBytes(logo.id, async () => (await fetch(await logo.url())).arrayBuffer());
                }}
              >
                <option value="">Choose…</option>
                {testLogos.map((l) => (
                  <option value={l.id} key={l.id}>
                    {l.id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </section>
        <p class="status" role="status" data-testid="status">
          {busy ?? ''}
        </p>
        {error && (
          <p class="error" role="alert" data-testid="error">
            {error}
          </p>
        )}
        {history && (
          <div class="workspace">
            <ImageView history={history} key={history.timeline} />
            <div class="side">
              <HistoryPanel
                history={history}
                platform={platform}
                onGo={(version) => void act('', () => engine.go(history.timeline, version))}
                onBack={() => move('back')}
                onForward={() => move('forward')}
              />
              {SHOW_TEST_TOOLS && (
                <TestStepsMenu history={history} onRun={(kind: string, params: JsonValue) => void act('Working…', () => engine.run(history.timeline, kind, params))} />
              )}
            </div>
          </div>
        )}
      </main>
    </>
  );
}

function describe(image: ImageInfo): string {
  const parts = [image.name, FORMAT_NAMES[image.format], `${image.originalWidth} × ${image.originalHeight} px`];
  if (image.width !== image.originalWidth || image.height !== image.originalHeight) {
    parts.push(`working copy ${image.width} × ${image.height} px`);
  }
  if (image.transparent) parts.push('transparent background');
  return parts.join(' · ');
}

/** The current version's picture, with an SVG drawn over it to compare. */
function ImageView({ history }: { history: History }) {
  const { image, picture, current } = history;
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const [overlay, setOverlay] = useState<{ name: string; pixels: RgbaImage } | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(50);
  const [difference, setDifference] = useState(false);
  const [drawError, setDrawError] = useState(false);

  // Draw in the same step that puts the canvases on the page, so a canvas is
  // never on show blank, even for a frame. Shapes are drawn as vectors first,
  // and the previous picture stays until they are ready.
  useLayoutEffect(() => {
    let live = true;
    const show = (layer: Parameters<typeof drawPicture>[2]) => {
      const canvas = base.current;
      if (!live || !canvas) return;
      setDrawError(false);
      drawPicture(canvas, picture, layer);
      canvas.dataset['version'] = current;
    };
    const layer = pictureLayer(picture, rasterizer);
    if (layer instanceof Promise) layer.then(show, () => live && setDrawError(true));
    else show(layer);
    return () => {
      live = false;
    };
  }, [picture, current]);
  useLayoutEffect(() => {
    if (overlay) draw(top.current, overlay.pixels);
  }, [overlay]);

  async function compare(file: File) {
    setOverlayError(null);
    try {
      const canvas = base.current;
      const pixels = await rasterizer.rasterize(await file.text(), canvas?.width ?? image.width, canvas?.height ?? image.height);
      setOverlay({ name: file.name, pixels });
    } catch {
      setOverlayError('This SVG could not be drawn.');
    }
  }

  return (
    <section class="view">
      <p data-testid="image-info">{describe(image)}</p>
      <div class={image.transparent ? 'stage checkered' : 'stage'}>
        <canvas
          ref={base}
          data-testid="image"
          data-format={image.format}
          data-width={image.width}
          data-height={image.height}
          data-original-width={image.originalWidth}
          data-original-height={image.originalHeight}
          data-transparent={String(image.transparent)}
        />
        {overlay && (
          <canvas
            ref={top}
            class="overlay"
            data-testid="overlay"
            style={{ opacity: difference ? 1 : opacity / 100, mixBlendMode: difference ? 'difference' : 'normal' }}
          />
        )}
      </div>
      {drawError && (
        <p class="error" role="alert">
          This version could not be drawn.
        </p>
      )}
      <div class="compare">
        <label class="button">
          Compare with an SVG
          <input
            type="file"
            accept=".svg,image/svg+xml"
            data-testid="svg-input"
            onChange={(e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              input.value = '';
              if (file) void compare(file);
            }}
          />
        </label>
        {overlay && (
          <>
            <span data-testid="overlay-name">{overlay.name}</span>
            <label>
              Opacity{' '}
              <input
                type="range"
                min={0}
                max={100}
                value={opacity}
                disabled={difference}
                onInput={(e) => setOpacity(Number(e.currentTarget.value))}
              />
            </label>
            <label>
              <input type="checkbox" checked={difference} onChange={(e) => setDifference(e.currentTarget.checked)} /> Show differences
            </label>
          </>
        )}
        {overlayError && (
          <p class="error" role="alert">
            {overlayError}
          </p>
        )}
      </div>
    </section>
  );
}
