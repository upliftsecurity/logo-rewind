import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { RgbaImage } from '@logo-rewind/engine';
import { CanvasRasterizer } from './canvas-rasterizer.ts';
import { EngineClient } from './engine-client.ts';
import type { TestLogo } from './fixtures.ts';
import type { ImageFormat, OpenedImage } from './protocol.ts';

/** The test logos are offered in development and the fixtures build, never in production (see vite.config.ts). */
const SHOW_TEST_LOGOS = import.meta.env.DEV || import.meta.env.MODE === 'fixtures';
const ACCEPT = 'image/png,image/jpeg,image/webp';
const FORMAT_NAMES: Record<ImageFormat, string> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' };

const engine = new EngineClient();
const rasterizer = new CanvasRasterizer();

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function draw(canvas: HTMLCanvasElement | null, image: RgbaImage) {
  if (!canvas) return;
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
}

export function App() {
  const [opened, setOpened] = useState<{ image: OpenedImage; key: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [testLogos, setTestLogos] = useState<TestLogo[]>([]);

  useEffect(() => {
    if (SHOW_TEST_LOGOS) void import('virtual:test-logos').then((m) => setTestLogos(m.TEST_LOGOS));
  }, []);

  async function openBytes(name: string, bytes: () => Promise<ArrayBuffer>) {
    setBusy(true);
    setError(null);
    try {
      const image = await engine.open(name, await bytes());
      setOpened((o) => ({ image, key: (o?.key ?? 0) + 1 }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const openFile = (file: File) => openBytes(file.name || 'Pasted image', () => file.arrayBuffer());

  // Layout effects run as the page is updated, not a frame later, so the
  // listener is there as soon as the page loads.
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
          {busy ? 'Opening…' : ''}
        </p>
        {error && (
          <p class="error" role="alert" data-testid="error">
            {error}
          </p>
        )}
        {opened && <ImageView image={opened.image} key={opened.key} />}
      </main>
    </>
  );
}

function describe(image: OpenedImage): string {
  const parts = [image.name, FORMAT_NAMES[image.format], `${image.originalWidth} × ${image.originalHeight} px`];
  if (image.width !== image.originalWidth || image.height !== image.originalHeight) {
    parts.push(`working copy ${image.width} × ${image.height} px`);
  }
  if (image.transparent) parts.push('transparent background');
  return parts.join(' · ');
}

/** The opened image, with an SVG drawn over it to compare. */
function ImageView({ image }: { image: OpenedImage }) {
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const [overlay, setOverlay] = useState<{ name: string; pixels: RgbaImage } | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(50);
  const [difference, setDifference] = useState(false);

  // Draw in the same step that puts the canvases on the page, so a canvas is
  // never on show blank, even for a frame.
  useLayoutEffect(() => draw(base.current, { width: image.width, height: image.height, data: new Uint8ClampedArray(image.pixels) }), [image]);
  useLayoutEffect(() => {
    if (overlay) draw(top.current, overlay.pixels);
  }, [overlay]);

  async function compare(file: File) {
    setOverlayError(null);
    try {
      const pixels = await rasterizer.rasterize(await file.text(), image.width, image.height);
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
