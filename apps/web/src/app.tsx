import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { JsonValue, RgbaImage, VersionId } from '@logo-rewind/engine';
import { CanvasRasterizer } from './canvas-rasterizer.ts';
import { CompareView } from './compare-view.tsx';
import { EngineClient } from './engine-client.ts';
import { ExportPanel } from './export-panel.tsx';
import type { TestLogo } from './fixtures.ts';
import { HistoryPanel } from './history-panel.tsx';
import { madeBy } from './history-tree.ts';
import { IconsView } from './icons-view.tsx';
import { detectPlatform, historyKey, inTextField } from './keys.ts';
import { LogoList } from './logo-list.tsx';
import { drawPicture, pictureLayer } from './picture.ts';
import { PreviewView } from './preview-view.tsx';
import { HISTORY_CAP, type FaviconExport, type History, type ImageFormat, type ImageInfo, type Logos } from './protocol.ts';
import { capSize } from './saving-note.ts';
import { ShapeMapOverlay, ShapeTools, ShapesOverlay } from './shape-tools.tsx';
import { SmallSizePanel } from './small-size-panel.tsx';
import { acceptParams, revertParams, suggestionRows } from './suggestions.ts';
import { SuggestionsPanel, type SuggestionsState } from './suggestions-panel.tsx';
import { TestStepsMenu } from './test-steps-menu.tsx';

/** The test logos and test steps are offered in development and the fixtures build, never in production (see vite.config.ts). */
const SHOW_TEST_TOOLS = import.meta.env.DEV || import.meta.env.MODE === 'fixtures';
const ACCEPT = 'image/png,image/jpeg,image/webp';
const SOURCE_URL = 'https://github.com/upliftsecurity/logo-rewind';
/** Kansei's web address, which the footer links "Kansei" to; null while unset, and the footer names it without a link. */
const KANSEI_URL: string | null = null;
const FORMAT_NAMES: Record<ImageFormat, string> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' };

const FIXTURES = import.meta.env.MODE === 'fixtures';
const query = new URLSearchParams(location.search);
/** The size cap; the browser tests lower it with ?cap= in megabytes, in the fixtures build only. */
const CAP = FIXTURES && Number(query.get('cap')) > 0 ? Number(query.get('cap')) * 1e6 : HISTORY_CAP;
const rasterizer = new CanvasRasterizer();
const engine = new EngineClient(rasterizer, {
  // The browser tests' switch for storage that won't open: the fixtures build only.
  failStorage: FIXTURES && query.get('storage') === 'off',
  cap: CAP,
});
const platform = detectPlatform(navigator as Navigator & { userAgentData?: { platform?: string } });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const names = new Intl.ListFormat('en', { type: 'conjunction' });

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
  const [logos, setLogos] = useState<Logos | null>(null);
  /** Logos whose history was removed to keep under the cap, until the notice is dismissed. */
  const [removed, setRemoved] = useState<string[]>([]);
  /** Versions marked to compare, in the order marked; they belong to `history`'s timeline. */
  const [marked, setMarked] = useState<VersionId[]>([]);
  /** Shapes selected on the current version's shape map, in the order chosen, and whether a cut is being drawn across the one selected. */
  const [selected, setSelected] = useState<number[]>([]);
  const [cutting, setCutting] = useState(false);
  /** Shapes selected on the current version's fitted shapes, by id, in the order chosen. */
  const [chosen, setChosen] = useState<string[]>([]);
  /** The favicon set the export panel made last, and whether the main view shows its icons instead of the logo. */
  const [favicon, setFavicon] = useState<FaviconExport | null>(null);
  const [showIcons, setShowIcons] = useState(false);
  /** The icons the main view shows: only those of the current version. */
  const icons = showIcons && favicon && favicon.version === history?.current ? favicon : null;
  /** Whether the current version's shapes are fitted, so they can be picked and flagged as lettering: a fit made it or a version it was made from. */
  const fitted = useMemo(() => history !== null && madeBy(history.versions, history.current, 'fit'), [history]);
  /** Whether they are repainted too, so they have a flat version and can be painted by hand; and whether the picture shows it. */
  const repainted = useMemo(() => history !== null && madeBy(history.versions, history.current, 'repaint'), [history]);
  const [flat, setFlat] = useState(false);
  /**
   * The current version's suggestions, once it is repainted, and the one
   * previewed, by id. They are found once the visitor asks, and from then on
   * for each repainted version of that logo: finding takes seconds, and other
   * requests wait for it.
   */
  const [finding, setFinding] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<{ timeline: string; version: VersionId; state: SuggestionsState } | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  // The latest history, for the keyboard listener; how many requests are out.
  const latest = useRef<History | null>(null);
  latest.current = history;
  const out = useRef(0);

  useEffect(() => {
    if (SHOW_TEST_TOOLS) void import('virtual:test-logos').then((m) => setTestLogos(m.TEST_LOGOS));
  }, []);

  const refreshLogos = () => engine.logos().then(setLogos, () => undefined);

  // A repainted version's suggestions, found in the worker when it is shown, once the visitor has asked.
  useEffect(() => {
    if (!history || !repainted || finding !== history.timeline) return;
    const { timeline, current: version } = history;
    let live = true;
    setSuggestions({ timeline, version, state: { kind: 'finding' } });
    engine.suggestions(timeline, version).then(
      (list) => live && setSuggestions({ timeline, version, state: { kind: 'listed', list } }),
      (e: unknown) => live && setSuggestions({ timeline, version, state: { kind: 'error', message: message(e) } }),
    );
    return () => {
      live = false;
    };
  }, [history?.timeline, history?.current, repainted, finding]);
  /** The current version's suggestions, being found until they are once asked for, and the row of the one previewed. */
  const suggesting: SuggestionsState | null =
    history && repainted
      ? finding !== history.timeline
        ? { kind: 'idle' }
        : suggestions?.timeline === history.timeline && suggestions.version === history.current
          ? suggestions.state
          : { kind: 'finding' }
      : null;
  const previewRow = useMemo(() => {
    if (suggesting?.kind !== 'listed' || previewing === null) return null;
    return suggestionRows(suggesting.list).groups.flatMap((g) => g.rows).find((r) => r.suggestion.id === previewing && !r.accepted) ?? null;
  }, [suggesting, previewing]);

  /** Shows a history; another logo's clears the marks for comparing and shows it with its gradients, and another version clears the shapes selected. */
  function showHistory(h: History | null) {
    if (h?.timeline !== latest.current?.timeline) {
      setMarked([]);
      setFlat(false);
    }
    if (h?.timeline !== latest.current?.timeline || h?.current !== latest.current?.current) clearSelection();
    latest.current = h;
    setHistory(h);
  }

  function clearSelection() {
    setSelected([]);
    setCutting(false);
    setChosen([]);
    setPreviewing(null);
  }

  /** Runs a step on the current version, saying `status` while it runs. */
  function runStep(status: string, kind: string, params: JsonValue) {
    const h = latest.current;
    if (h) void act(status, () => engine.run(h.timeline, kind, params));
  }

  /** A shape clicked: with Shift, added to the selection or taken out of it; otherwise selected alone, or unselected if it was. */
  function pick(shape: number, add: boolean) {
    setCutting(false);
    setSelected((s) => (add ? (s.includes(shape) ? s.filter((l) => l !== shape) : [...s, shape]) : s.length === 1 && s[0] === shape ? [] : [shape]));
  }

  /** A fitted shape clicked, chosen as `pick` chooses shapes on a shape map. */
  function choose(shape: string, add: boolean) {
    setChosen((s) => (add ? (s.includes(shape) ? s.filter((id) => id !== shape) : [...s, shape]) : s.length === 1 && s[0] === shape ? [] : [shape]));
  }

  /** Sends a request to the engine, saying `status` (if any) until every request is answered, and shows the history it gives back. */
  async function act(status: string, request: () => Promise<History | null>) {
    out.current++;
    if (status) setBusy(status);
    setError(null);
    try {
      const h = await request();
      if (h) showHistory(h);
    } catch (e) {
      setError(message(e));
    } finally {
      if (--out.current === 0) setBusy(null);
      void refreshLogos();
    }
  }

  async function deleteLogo(id: string) {
    setError(null);
    try {
      setLogos(await engine.delete(id));
      if (latest.current?.timeline === id) showHistory(null);
    } catch (e) {
      setError(message(e));
    }
  }

  function mark(version: VersionId, on: boolean) {
    // A third mark replaces the one marked first.
    setMarked((m) => (on ? [...m.filter((v) => v !== version), version].slice(-2) : m.filter((v) => v !== version)));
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
    engine.onRemoved = (gone) => {
      setRemoved((r) => [...r, ...gone]);
      void refreshLogos();
    };
    void act('', () => engine.resume());
  }, []);

  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !latest.current || inTextField(e.target)) return;
      if (e.key === 'Escape') {
        clearSelection();
        return;
      }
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
        <p>
          Turn an AI-generated logo image into a clean, editable SVG: exact geometry, simple gradients, and a flat version for small sizes. Free and{' '}
          <a href={SOURCE_URL}>open source</a>.
        </p>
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
        {removed.length > 0 && (
          <p class="note removed" role="status" data-testid="removed-note">
            To keep history under {capSize(CAP)}, the history of {names.format(removed)} was removed from this browser.{' '}
            <button type="button" data-testid="removed-dismiss" onClick={() => setRemoved([])}>
              Dismiss
            </button>
          </p>
        )}
        {history && (
          <div class="workspace">
            {comparing(history, marked) ? (
              <CompareView
                history={history}
                versions={comparing(history, marked)!}
                engine={engine}
                rasterizer={rasterizer}
                onClose={() => setMarked([])}
              />
            ) : (
              <>
                {previewRow ? (
                  <PreviewView
                    key={`${history.timeline}/${history.current}/${previewRow.suggestion.id}`}
                    history={history}
                    suggestion={previewRow.suggestion}
                    engine={engine}
                    rasterizer={rasterizer}
                    canAccept={busy === null && previewRow.blockedBy.length === 0}
                    onAccept={() => runStep('Accepting…', 'accept-suggestion', acceptParams(previewRow.suggestion))}
                    onClose={() => setPreviewing(null)}
                  />
                ) : (
                  icons && <IconsView favicon={icons} />
                )}
                {/* Hidden, not removed, while a preview or the icons are shown: it keeps its SVG to compare and its small-size check. */}
                <ImageView
                  history={history}
                  key={history.timeline}
                  hidden={previewRow !== null || icons !== null}
                  selected={selected}
                  cutting={cutting}
                  chosen={chosen}
                  flat={repainted && flat}
                  onPick={pick}
                  onChoose={fitted ? choose : null}
                  onCutDrawn={(cut) => {
                    const [shape] = selected;
                    setCutting(false);
                    if (shape !== undefined) runStep('Splitting…', 'split-shape', { shape, cut });
                  }}
                />
              </>
            )}
            <div class="side">
              <ShapeTools
                picture={history.picture}
                selected={selected}
                cutting={cutting}
                fitted={fitted}
                chosen={chosen}
                repainted={repainted}
                flat={flat}
                busy={busy !== null}
                onSeparate={() => runStep('Separating into shapes…', 'separate', {})}
                onMerge={() => runStep('Merging…', 'merge-shapes', { shapes: selected })}
                onCut={setCutting}
                onClear={clearSelection}
                onTrace={() => runStep('Tracing outlines…', 'trace', {})}
                onFit={() => runStep('Fitting outlines…', 'fit', {})}
                onFlag={(lettering) => runStep('Flagging…', lettering ? 'flag-lettering' : 'unflag-lettering', { shapes: chosen })}
                onRepaint={() => runStep('Repainting…', 'repaint', {})}
                onView={setFlat}
                onPaint={(gradient) => runStep('Painting…', gradient ? 'paint-gradient' : 'paint-solid', { shapes: chosen })}
                onFlatColor={(color) => runStep('Painting…', 'set-flat-color', { shapes: chosen, color })}
              />
              {suggesting && (
                <SuggestionsPanel
                  version={history.current}
                  state={suggesting}
                  previewing={previewing}
                  busy={busy !== null}
                  onFind={() => setFinding(history.timeline)}
                  onPreview={setPreviewing}
                  onAccept={(s) => runStep('Accepting…', 'accept-suggestion', acceptParams(s))}
                  onRevert={(a) => runStep('Reverting…', 'revert-suggestion', revertParams(a))}
                />
              )}
              <HistoryPanel
                history={history}
                platform={platform}
                cap={CAP}
                marked={marked}
                onMark={mark}
                onGo={(version) => void act('', () => engine.go(history.timeline, version))}
                onBack={() => move('back')}
                onForward={() => move('forward')}
              />
              <ExportPanel
                key={`${history.timeline}/${history.current}`}
                history={history}
                engine={engine}
                favicon={favicon}
                onFavicon={setFavicon}
                showIcons={showIcons}
                onShowIcons={setShowIcons}
              />
              {SHOW_TEST_TOOLS && (
                <TestStepsMenu history={history} onRun={(kind: string, params: JsonValue) => void act('Working…', () => engine.run(history.timeline, kind, params))} />
              )}
            </div>
          </div>
        )}
        {logos && (
          <LogoList
            logos={logos}
            cap={CAP}
            onReopen={(id) => void act('Opening…', () => engine.reopen(id))}
            onDelete={(id) => void deleteLogo(id)}
          />
        )}
      </main>
      <footer>
        <p>
          Built with {KANSEI_URL ? <a href={KANSEI_URL}>Kansei</a> : 'Kansei'} · <a href={SOURCE_URL}>Source code</a> ·{' '}
          <a href={`${import.meta.env.BASE_URL}third-party-notices.txt`}>Third-party notices</a>
        </p>
      </footer>
    </>
  );
}

/** The two marked versions to compare, earlier made first; null unless two are marked. */
function comparing(history: History, marked: readonly VersionId[]): readonly [VersionId, VersionId] | null {
  if (marked.length !== 2) return null;
  const order = history.versions.map((v) => v.version);
  const [a, b] = [...marked].sort((x, y) => order.indexOf(x) - order.indexOf(y));
  return a !== undefined && b !== undefined && order.includes(a) ? [a, b] : null;
}

function describe(image: ImageInfo): string {
  const parts = [image.name, FORMAT_NAMES[image.format], `${image.originalWidth} × ${image.originalHeight} px`];
  if (image.width !== image.originalWidth || image.height !== image.originalHeight) {
    parts.push(`working copy ${image.width} × ${image.height} px`);
  }
  if (image.transparent) parts.push('transparent background');
  return parts.join(' · ');
}

interface ImageViewProps {
  history: History;
  /** Hidden, not removed, while the icons are shown. */
  hidden: boolean;
  /** On a shape map: the shapes selected, whether a cut is being drawn, and what to do with a click or a cut. */
  selected: readonly number[];
  cutting: boolean;
  onPick: (shape: number, add: boolean) => void;
  onCutDrawn: (cut: [number, number][]) => void;
  /** On fitted shapes: the shapes selected, and what to do with a click; null where shapes can't be picked. */
  chosen: readonly string[];
  onChoose: ((shape: string, add: boolean) => void) | null;
  /** On repainted shapes: whether to show the flat version. */
  flat: boolean;
}

/**
 * The current version's picture, with an SVG drawn over it to compare; on a
 * shape map, its shapes to pick and cut; on shapes, their lettering and
 * complex shading marked, and once fitted, the shapes to pick; once
 * repainted, with its gradients or flat.
 */
function ImageView({ history, hidden, selected, cutting, onPick, onCutDrawn, chosen, onChoose, flat }: ImageViewProps) {
  const { image, picture, current } = history;
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const [overlay, setOverlay] = useState<{ name: string; svg: string; pixels: RgbaImage } | null>(null);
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
      canvas.dataset['view'] = flat ? 'flat' : 'gradient';
    };
    const layer = pictureLayer(picture, rasterizer, undefined, flat);
    if (layer instanceof Promise) layer.then(show, () => live && setDrawError(true));
    else show(layer);
    return () => {
      live = false;
    };
  }, [picture, current, flat]);
  useLayoutEffect(() => {
    if (overlay) draw(top.current, overlay.pixels);
  }, [overlay]);

  async function compare(file: File) {
    setOverlayError(null);
    try {
      const canvas = base.current;
      const svg = await file.text();
      const pixels = await rasterizer.rasterize(svg, canvas?.width ?? image.width, canvas?.height ?? image.height);
      setOverlay({ name: file.name, svg, pixels });
    } catch {
      setOverlayError('This SVG could not be drawn.');
    }
  }

  return (
    <section class="view" hidden={hidden}>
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
        {picture.content.kind === 'shape-map' && (
          <ShapeMapOverlay
            picture={picture}
            content={picture.content}
            selected={selected}
            cutting={cutting}
            onPick={onPick}
            onCutDrawn={onCutDrawn}
          />
        )}
        {picture.content.kind === 'shapes' && <ShapesOverlay picture={picture} content={picture.content} chosen={chosen} onPick={onChoose} />}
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
      <SmallSizePanel engine={engine} compared={overlay && { name: overlay.name, svg: overlay.svg }} picture={picture} />
    </section>
  );
}
