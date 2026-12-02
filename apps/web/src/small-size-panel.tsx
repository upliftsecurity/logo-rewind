// The "Small sizes" panel (#9, docs/SMALL-SIZES.md): the logo without its
// background at each icon size, actual size, with a magnified real-pixel
// view and the warnings for what breaks. The check runs in the engine's
// worker; every size's preview comes first, then the chosen size's warnings,
// which take from a second to a minute or two at the largest sizes.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  SMALL_SIZES,
  TAB_BACKGROUND_DARK,
  TAB_BACKGROUND_LIGHT,
  colorToHex,
  type Color,
  type RgbaImage,
  type SmallSizeVersion,
  type SmallSizeWarning,
  type VersionPicture,
} from '@logo-rewind/engine';
import type { EngineClient } from './engine-client.ts';
import { KIND_COLORS, KIND_LABELS, MAGNIFIED_MAX, drawMagnified, drawMarked, hexColor, magnification, smallSizeSources, type SmallSizeSource } from './small-size-view.ts';

type BackgroundChoice = 'light' | 'dark' | 'custom';

interface Opened {
  source: SmallSizeSource;
  check: number;
  drawn: boolean;
  leftOut: string[];
}

interface Checked {
  key: string;
  preview: RgbaImage;
  warnings: SmallSizeWarning[];
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A view's key: everything that changes what it shows. */
function viewKey(check: number, size: number, density: number, version: SmallSizeVersion, background: Color): string {
  return `${check}/${size}@${density}/${version}/${background.r},${background.g},${background.b}`;
}

function putPixels(canvas: HTMLCanvasElement | null, image: RgbaImage): void {
  if (!canvas) return;
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
}

export function SmallSizePanel({ engine, compared, picture }: { engine: EngineClient; compared: { name: string; svg: string } | null; picture: VersionPicture }) {
  const sources = smallSizeSources(compared, picture);
  // What is checked: an SVG opened to compare, as soon as it is opened; the
  // current version only when asked for, as a version can hold many shapes
  // and history moves change it.
  const [sourceKey, setSourceKey] = useState<SmallSizeSource['key'] | null>(compared ? 'compared' : null);
  useEffect(() => {
    if (compared) setSourceKey('compared');
  }, [compared?.svg]);
  const source = sources.find((s) => s.key === sourceKey) ?? null;

  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [density, setDensity] = useState<1 | 2>(1);
  const [backgroundChoice, setBackgroundChoice] = useState<BackgroundChoice>('light');
  const [custom, setCustom] = useState('#2563eb');
  const [version, setVersion] = useState<SmallSizeVersion>('gradient');
  const [size, setSize] = useState<number>(16);
  const [previews, setPreviews] = useState<Map<string, RgbaImage>>(new Map());
  const [checked, setChecked] = useState<Checked | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);

  const background = (backgroundChoice === 'custom' ? hexColor(custom) : hexColor(backgroundChoice === 'light' ? TAB_BACKGROUND_LIGHT : TAB_BACKGROUND_DARK)) ?? { r: 255, g: 255, b: 255 };
  const ready = opened !== null && opened.source.svg === source?.svg && opened.drawn;
  const key = ready ? viewKey(opened.check, size, density, version, background) : null;

  // Open the check on the source; close it when there is none, or the panel goes.
  useEffect(() => {
    setOpened(null);
    if (!source) {
      void engine.smallClose().catch(() => undefined);
      return;
    }
    let live = true;
    setError(null);
    setPreviews(new Map());
    setChecked(null);
    engine.smallOpen(source.svg).then(
      (o) => live && setOpened({ source, ...o }),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [source?.svg]);
  useEffect(() => () => void engine.smallClose().catch(() => undefined), []);

  // Every size's preview, for this density, version and background.
  const bgKey = `${background.r},${background.g},${background.b}`;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const keys = SMALL_SIZES.map((s) => viewKey(opened.check, s, density, version, background));
    // Keep only this choice's previews: each background has its own, and a custom colour can be changed many times.
    setPreviews((m) => new Map([...m].filter(([k]) => keys.includes(k))));
    for (const s of SMALL_SIZES) {
      const k = viewKey(opened.check, s, density, version, background);
      if (previews.has(k)) continue;
      engine.smallView(opened.check, { size: s, density, version, background }, false).then(
        ({ preview }) => live && setPreviews((m) => new Map(m).set(k, preview)),
        (e: unknown) => live && setError(message(e)),
      );
    }
    return () => {
      live = false;
    };
  }, [ready, opened?.check, density, version, bgKey]);

  // The chosen size's warnings.
  useEffect(() => {
    if (!ready || !key) return;
    let live = true;
    setChosen(null);
    engine.smallView(opened.check, { size, density, version, background }, true).then(
      ({ preview, warnings }) => live && setChecked({ key, preview, warnings: warnings ?? [] }),
      (e: unknown) => live && setError(message(e)),
    );
    return () => {
      live = false;
    };
  }, [key]);

  if (sources.length === 0) return null;
  const others = sources.filter((s) => s.key !== source?.key);
  const current = checked?.key === key ? checked : null;
  const side = size * density;
  const magnified = size <= MAGNIFIED_MAX;

  return (
    <section class="small-sizes" aria-label="Small sizes" data-testid="small-sizes" data-state={!source ? 'idle' : error ? 'error' : !opened ? 'opening' : opened.drawn ? 'ready' : 'empty'}>
      <h2>Small sizes</h2>
      {source ? (
        <>
          <p data-testid="small-source">{source.label}</p>
          <p>
            Each size shows the logo without its background, at actual size, as a browser tab or app icon would. Choose a size to see its pixels
            and what breaks there.
          </p>
        </>
      ) : (
        <p>See the logo at icon sizes, as a browser tab or app icon would show it, and what breaks there.</p>
      )}
      {others.length > 0 && (
        <div class="small-controls">
          {others.map((s) => (
            <button type="button" key={s.key} data-testid={`small-source-${s.key}`} onClick={() => setSourceKey(s.key)}>
              {s.key === 'current' ? 'Check the current version' : 'Check the compared SVG'}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p class="error" role="alert" data-testid="small-error">
          {error}
        </p>
      )}
      {opened && !opened.drawn && <p data-testid="small-empty">This SVG draws nothing, so there is nothing to show at small sizes.</p>}
      {opened && opened.leftOut.length > 0 && (
        <div class="note" data-testid="small-left-out">
          The check reads filled shapes with their colours and gradients, so it can differ from the SVG as drawn above:
          <ul>
            {opened.leftOut.map((w) => (
              <li key={w}>{w}.</li>
            ))}
          </ul>
        </div>
      )}
      {ready && (
        <>
          <div class="small-controls">
            <span role="group" aria-label="Density">
              <label>
                <input type="radio" name="small-density" checked={density === 1} data-testid="small-density-1" onChange={() => setDensity(1)} /> 1x
              </label>
              <label>
                <input type="radio" name="small-density" checked={density === 2} data-testid="small-density-2" onChange={() => setDensity(2)} /> 2x (high-resolution screens)
              </label>
            </span>
            <span role="group" aria-label="Background">
              <label>
                <input type="radio" name="small-background" checked={backgroundChoice === 'light'} data-testid="small-background-light" onChange={() => setBackgroundChoice('light')} /> Light
              </label>
              <label>
                <input type="radio" name="small-background" checked={backgroundChoice === 'dark'} data-testid="small-background-dark" onChange={() => setBackgroundChoice('dark')} /> Dark
              </label>
              <label>
                <input type="radio" name="small-background" checked={backgroundChoice === 'custom'} data-testid="small-background-custom" onChange={() => setBackgroundChoice('custom')} /> Custom
              </label>
              <input
                type="color"
                value={custom}
                aria-label="Custom background colour"
                data-testid="small-background-color"
                onChange={(e) => {
                  setCustom(e.currentTarget.value);
                  setBackgroundChoice('custom');
                }}
              />
            </span>
            <span role="group" aria-label="Version">
              <label>
                <input type="radio" name="small-version" checked={version === 'gradient'} data-testid="small-version-gradient" onChange={() => setVersion('gradient')} /> Gradients
              </label>
              <label>
                <input type="radio" name="small-version" checked={version === 'flat'} data-testid="small-version-flat" onChange={() => setVersion('flat')} /> Flat colours
              </label>
            </span>
          </div>
          <div class="small-previews" role="group" aria-label="Sizes">
            {SMALL_SIZES.map((s) => (
              <SizeButton
                key={s}
                size={s}
                density={density}
                preview={previews.get(viewKey(opened.check, s, density, version, background)) ?? null}
                chosen={s === size}
                onChoose={() => setSize(s)}
              />
            ))}
          </div>
          <div class="small-detail" data-testid="small-detail" data-view={`${size}@${density}x ${version} ${colorToHex(background)}`} data-checked={String(current !== null)}>
            <h3>
              {size} px{density === 2 ? ' at 2x' : ''}
              {magnified ? ', magnified' : ''}
            </h3>
            {current &&
              (magnified ? (
                <Magnified preview={current.preview} zoom={magnification(side)} warnings={current.warnings} chosen={chosen} />
              ) : (
                <Marked preview={current.preview} size={size} warnings={current.warnings} chosen={chosen} />
              ))}
            <p class="status" role="status" data-testid="small-status">
              {!current
                ? `Checking ${size} px${density === 2 ? ' at 2x' : ''}…${side >= 512 ? ' At this size it can take a minute or two.' : side >= 128 ? ' At this size it can take up to a minute.' : ''}`
                : current.warnings.length === 0
                  ? 'No warnings at this size.'
                  : `${current.warnings.length} ${current.warnings.length === 1 ? 'warning' : 'warnings'}. Choose one to see where it is.`}
            </p>
            {current && current.warnings.length > 0 && (
              <ul class="small-warnings">
                {current.warnings.map((w, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={chosen === i}
                      data-testid="small-warning"
                      data-kind={w.kind}
                      data-borderline={String(w.borderline)}
                      onClick={() => setChosen(chosen === i ? null : i)}
                    >
                      <span class="small-kind" style={{ borderColor: KIND_COLORS[w.kind] }}>
                        {KIND_LABELS[w.kind]}
                      </span>{' '}
                      {w.color && <span class="small-swatch" style={{ background: colorToHex(w.color) }} aria-hidden="true" />}
                      {w.message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** A size's preview at actual size: 1 CSS px per px, so at 2x its 2 device px per px show as a high-resolution screen shows them. */
function SizeButton({ size, density, preview, chosen, onChoose }: { size: number; density: number; preview: RgbaImage | null; chosen: boolean; onChoose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (preview) putPixels(canvas.current, preview);
  }, [preview]);
  return (
    <button type="button" class="small-size" aria-pressed={chosen} data-testid="small-size" data-size={size} onClick={onChoose}>
      <canvas
        ref={canvas}
        width={size * density}
        height={size * density}
        style={{ width: `${size}px`, height: `${size}px` }}
        data-testid="small-preview"
        data-size={size}
        data-density={density}
        data-ready={String(preview !== null)}
      />
      <span>{size} px</span>
    </button>
  );
}

function Magnified(props: { preview: RgbaImage; zoom: number; warnings: SmallSizeWarning[]; chosen: number | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (canvas.current) drawMagnified(canvas.current, props.preview, props.zoom, props.warnings, props.chosen);
  }, [props.preview, props.zoom, props.warnings, props.chosen]);
  return <canvas ref={canvas} class="small-magnified" data-testid="small-magnified" data-side={props.preview.width} data-zoom={props.zoom} />;
}

function Marked(props: { preview: RgbaImage; size: number; warnings: SmallSizeWarning[]; chosen: number | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (canvas.current) drawMarked(canvas.current, props.preview, props.size, props.warnings, props.chosen);
  }, [props.preview, props.size, props.warnings, props.chosen]);
  return <canvas ref={canvas} class="small-marked" data-testid="small-marked" data-side={props.preview.width} />;
}
