// The export panel, on the current version: download the two SVGs and the
// favicon set, pick the version for each app icon, each colour's light and
// dark variant and the tile's colour, and see the icons at real size (in the
// main view, icons-view.tsx). The panel is remade for each version, starting
// from the default choices.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  FAVICON,
  MIN_GRAPHIC_CONTRAST,
  colorToHex,
  needsVariant,
  tabBackground,
  type Color,
  type SolidPaint,
  type SvgVersion,
  type TabColor,
  type TabMode,
} from '@logo-rewind/engine';
import { download } from './download.ts';
import type { EngineClient } from './engine-client.ts';
import {
  APP_ICON_NAMES,
  DEFAULT_CHOICES,
  TAB_MODES,
  contrastOn,
  exportName,
  faviconChoices,
  formatRatio,
  hexColor,
  paintName,
  pickOf,
  pickedPaint,
  type ExportChoices,
  type VariantPick,
} from './export-choices.ts';
import type { FaviconExport, History } from './protocol.ts';

/** Ms to wait after a change before making the set again, so a colour dragged across the picker makes it once. */
const SETTLE = 250;

const MODE_NAMES: Record<TabMode, string> = { light: 'Light tab', dark: 'Dark tab' };

const WHITE: Color = { r: 255, g: 255, b: 255 };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface ExportPanelProps {
  history: History;
  engine: EngineClient;
  /** The favicon set the panel made last; it may be another version's. */
  favicon: FaviconExport | null;
  onFavicon: (favicon: FaviconExport) => void;
  /** Whether the main view shows the icons at real size. */
  showIcons: boolean;
  onShowIcons: (show: boolean) => void;
}

export function ExportPanel({ history, engine, favicon, onFavicon, showIcons, onShowIcons }: ExportPanelProps) {
  const { timeline, current } = history;
  const shapes = history.picture.content.kind === 'shapes';
  const [choices, setChoices] = useState<ExportChoices>(DEFAULT_CHOICES);
  const [making, setMaking] = useState(shapes);
  const [error, setError] = useState<string | null>(null);
  const [svgError, setSvgError] = useState<string | null>(null);
  /** The tile colour the visitor picked, if any. */
  const [tileColor, setTileColor] = useState<Color | null>(null);
  /** Counts the sets asked for; only the latest is shown. */
  const asked = useRef(0);
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const set = favicon?.version === current ? favicon : null;
  const colors = set?.colors ?? [];
  const latest = (n: number) => live.current && asked.current === n;

  useEffect(() => {
    if (!shapes) return;
    const n = ++asked.current;
    setMaking(true);
    const timer = setTimeout(async () => {
      try {
        const made = await engine.favicon(timeline, current, faviconChoices(choices, colors));
        if (!latest(n)) return;
        setError(null);
        onFavicon(made);
      } catch (e) {
        if (latest(n)) setError(message(e));
      } finally {
        if (latest(n)) setMaking(false);
      }
    }, SETTLE);
    return () => clearTimeout(timer);
  }, [choices]);

  async function downloadSvg(version: SvgVersion) {
    setSvgError(null);
    try {
      const text = await engine.exportSvg(timeline, current, version);
      download(exportName(history.image.name, `-${version}.svg`), new Blob([text], { type: 'image/svg+xml' }));
    } catch (e) {
      if (live.current) setSvgError(message(e));
    }
  }

  const pick = (mode: TabMode, key: string, p: VariantPick) =>
    setChoices((c) => ({ ...c, picks: { ...c.picks, [mode]: { ...c.picks[mode], [key]: p } } }));

  // The tile: by default the logo's background, none when it has none.
  const background = history.picture.background;
  const tile = choices.tile === 'background' ? background : choices.tile;
  // The colour the tile has when on, kept while it is off: the visitor's pick, else the logo's background.
  const pickerColor = tileColor ?? background ?? WHITE;

  if (!shapes) {
    return (
      <section class="export" aria-label="Export" data-testid="export">
        <h2>Export</h2>
        <p class="hint" data-testid="export-none">
          This version has no shapes yet, so there is nothing to export.
        </p>
      </section>
    );
  }

  return (
    <section class="export" aria-label="Export" data-testid="export" data-making={String(making)}>
      <h2>Export</h2>

      <h3>SVGs</h3>
      <p class="hint">To keep working on the logo in Figma, Illustrator or Inkscape.</p>
      <div class="export-buttons">
        <button type="button" data-testid="export-svg-gradient" onClick={() => void downloadSvg('gradient')}>
          Gradient SVG
        </button>
        <button type="button" data-testid="export-svg-flat" onClick={() => void downloadSvg('flat')}>
          Flat SVG
        </button>
      </div>
      {svgError && (
        <p class="error" role="alert">
          {svgError}
        </p>
      )}

      <h3>Favicon set</h3>
      <p class="hint">Icons for a website’s tabs and for phones’ home screens, with the HTML to paste into its pages.</p>

      <fieldset>
        <legend>App icons</legend>
        {FAVICON.APP_SIZES.map((size) => (
          <label class="field" key={size}>
            {APP_ICON_NAMES[size]}
            <select
              data-testid={`app-version-${size}`}
              value={choices.appVersions[size]}
              onChange={(e) => {
                const version = e.currentTarget.value as SvgVersion;
                setChoices((c) => ({ ...c, appVersions: { ...c.appVersions, [size]: version } }));
              }}
            >
              <option value="gradient">Gradient</option>
              <option value="flat">Flat</option>
            </select>
          </label>
        ))}
        <div class="field">
          <label>
            <input
              type="checkbox"
              data-testid="tile-on"
              checked={tile !== null}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                setChoices((c) => ({ ...c, tile: on ? pickerColor : null }));
              }}
            />{' '}
            Tile behind the logo
          </label>
          <input
            type="color"
            aria-label="Tile colour"
            data-testid="tile-color"
            disabled={tile === null}
            value={colorToHex(pickerColor)}
            onInput={(e) => {
              const color = hexColor(e.currentTarget.value);
              setTileColor(color);
              setChoices((c) => ({ ...c, tile: color }));
            }}
          />
        </div>
      </fieldset>

      <fieldset>
        <legend>Tab icons</legend>
        <p class="hint">
          Always the flat version. Each colour that meets the tab needs a contrast of at least {MIN_GRAPHIC_CONTRAST}:1 with it, on a light tab
          and on a dark one.
        </p>
        <ul class="tab-colors" data-testid="tab-colors">
          {colors.map((c) => (
            <TabColorRow key={c.key} color={c} colors={colors} choices={choices} onPick={pick} />
          ))}
        </ul>
      </fieldset>

      <p class="status" role="status" data-testid="export-status">
        {making ? 'Making the favicon set…' : ''}
      </p>
      {error && (
        <p class="error" role="alert" data-testid="export-error">
          {error}
        </p>
      )}
      <div class="export-buttons">
        <button
          type="button"
          data-testid="export-favicon"
          disabled={making || !set || error !== null}
          onClick={() => set && download(exportName(history.image.name, '-favicon.zip'), new Blob([set.zip], { type: 'application/zip' }))}
        >
          Favicon set (.zip)
        </button>
        <button type="button" data-testid="show-icons" aria-pressed={showIcons} disabled={!set} onClick={() => onShowIcons(!showIcons)}>
          {showIcons ? 'Back to the logo' : 'See the icons at real size'}
        </button>
      </div>
    </section>
  );
}

function Swatch({ paint, on }: { paint: SolidPaint; on?: Color }) {
  return (
    <span class="swatch-ground" style={on ? { backgroundColor: colorToHex(on) } : undefined}>
      <span class="swatch" style={{ backgroundColor: colorToHex(paint.color), opacity: paint.opacity }} />
    </span>
  );
}

interface TabColorRowProps {
  color: TabColor;
  colors: readonly TabColor[];
  choices: ExportChoices;
  onPick: (mode: TabMode, key: string, pick: VariantPick) => void;
}

/** One flat colour: how it fares on each tab, and the colour picked where it needs a variant. */
function TabColorRow({ color: c, colors, choices, onPick }: TabColorRowProps) {
  return (
    <li class="tab-color" data-testid="tab-color" data-key={c.key}>
      <p class="tab-color-name">
        <Swatch paint={c.paint} /> {paintName(c.paint)}
      </p>
      {c.borders ? (
        TAB_MODES.map((mode) =>
          needsVariant(c, mode) ? (
            <VariantLine key={mode} color={c} mode={mode} colors={colors} pick={pickOf(choices, mode, c.key)} onPick={(p) => onPick(mode, c.key, p)} />
          ) : (
            <p class="mode-line" key={mode} data-testid={`mode-${mode}`}>
              {MODE_NAMES[mode]}: {formatRatio(c[mode].ratio)}, kept as it is.
            </p>
          ),
        )
      ) : (
        <p class="mode-line" data-testid="inside">
          Only inside other shapes, so it never meets the tab and is kept as it is.
        </p>
      )}
    </li>
  );
}

interface VariantLineProps {
  color: TabColor;
  mode: TabMode;
  colors: readonly TabColor[];
  pick: VariantPick;
  onPick: (pick: VariantPick) => void;
}

/** A colour that falls short on one tab, and what it is drawn in there. */
function VariantLine({ color: c, mode, colors, pick, onPick }: VariantLineProps) {
  const paint = pickedPaint(c, mode, pick, colors);
  const shown = contrastOn(paint, mode);
  const value = pick.kind === 'logo' ? `logo:${pick.key}` : pick.kind;
  const suggestion = c[mode].suggestion!;
  return (
    <div class="mode-line" data-testid={`mode-${mode}`}>
      <p>
        {MODE_NAMES[mode]}: {formatRatio(c[mode].ratio)}, under {MIN_GRAPHIC_CONTRAST}:1, so tab icons draw it in:
      </p>
      <div class="variant">
        <Swatch paint={paint} on={tabBackground(mode)} />
        <select
          aria-label={`${MODE_NAMES[mode]} colour for ${paintName(c.paint)}`}
          data-testid={`variant-${mode}`}
          value={value}
          onChange={(e) => {
            const v = e.currentTarget.value;
            onPick(
              v === 'suggestion' || v === 'keep'
                ? { kind: v }
                : v === 'any'
                  ? { kind: 'any', color: paint.color }
                  : { kind: 'logo', key: v.slice('logo:'.length) },
            );
          }}
        >
          <option value="suggestion">Suggested: {paintName(suggestion)}</option>
          <option value="keep">As it is</option>
          {colors
            .filter((x) => x.key !== c.key)
            .map((x) => (
              <option value={`logo:${x.key}`} key={x.key}>
                From the logo: {paintName(x.paint)}
              </option>
            ))}
          <option value="any">Another colour…</option>
        </select>
        {pick.kind === 'any' && (
          <input
            type="color"
            aria-label={`${MODE_NAMES[mode]} colour for ${paintName(c.paint)}, any colour`}
            data-testid={`variant-${mode}-color`}
            value={colorToHex(pick.color)}
            onInput={(e) => onPick({ kind: 'any', color: hexColor(e.currentTarget.value) })}
          />
        )}
        <span class={shown.passes ? 'ratio' : 'ratio short'} data-testid={`variant-${mode}-ratio`}>
          {formatRatio(shown.ratio)}
        </span>
      </div>
    </div>
  );
}
