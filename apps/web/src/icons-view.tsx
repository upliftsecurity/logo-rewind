// The favicon set's icons at their real size, on a light tab and on a dark
// one: the tab icon as Chrome and Firefox draw the SVG favicon in each mode,
// the .ico's images (light colours in both, since an .ico can't switch), and
// the app icons.
import { useEffect, useMemo } from 'preact/hooks';
import { FAVICON, FAVICON_FILES, colorToHex, tabBackground, type AppIconSize } from '@logo-rewind/engine';
import { APP_ICON_NAMES, TAB_MODES, icoImages } from './export-choices.ts';
import type { FaviconExport } from './protocol.ts';

const APP_FILES: Record<AppIconSize, string> = {
  180: FAVICON_FILES.appleTouchIcon,
  192: FAVICON_FILES.icon192,
  512: FAVICON_FILES.icon512,
};

/** The text on each tab's background, as the sample pages have it. */
const TEXT = { light: '#15141a', dark: '#fbfbfe' };

export function IconsView({ favicon }: { favicon: FaviconExport }) {
  const urls = useMemo(() => {
    const url = (bytes: BlobPart, type: string) => URL.createObjectURL(new Blob([bytes], { type }));
    const file = (name: string) => favicon.files.find((f) => f.name === name)!.bytes;
    return {
      tab: { light: url(favicon.tabIcons.light, 'image/svg+xml'), dark: url(favicon.tabIcons.dark, 'image/svg+xml') },
      ico: icoImages(file(FAVICON_FILES.ico)).map((im) => ({ size: im.size, url: url(im.png as Uint8Array<ArrayBuffer>, 'image/png') })),
      app: FAVICON.APP_SIZES.map((size) => ({ size, url: url(file(APP_FILES[size]), 'image/png') })),
    };
  }, [favicon]);
  useEffect(
    () => () => {
      for (const u of [urls.tab.light, urls.tab.dark, ...urls.ico.map((i) => i.url), ...urls.app.map((a) => a.url)]) URL.revokeObjectURL(u);
    },
    [urls],
  );

  return (
    <section class="view icons" aria-label="Icons at real size" data-testid="icons-view" data-version={favicon.version}>
      <p>The favicon set at its real size, on a light tab and on a dark tab.</p>
      {TAB_MODES.map((mode) => (
        <div
          class="icon-mode"
          key={mode}
          data-testid={`icons-${mode}`}
          style={{ backgroundColor: colorToHex(tabBackground(mode)), color: TEXT[mode] }}
        >
          <h3>{mode === 'light' ? 'Light tab' : 'Dark tab'}</h3>
          <h4>Tab icon, as Chrome and Firefox show it</h4>
          <div class="icon-row">
            {FAVICON.ICO_SIZES.map((size) => (
              <figure key={size}>
                <img src={urls.tab[mode]} width={size} height={size} alt="" data-testid={`tab-icon-${mode}`} />
                <figcaption>{size} px</figcaption>
              </figure>
            ))}
          </div>
          <h4>The .ico, for other browsers, in the light colours</h4>
          <div class="icon-row">
            {urls.ico.map((im) => (
              <figure key={im.size}>
                <img src={im.url} width={im.size} height={im.size} alt="" data-testid={`ico-${mode}`} />
                <figcaption>{im.size} px</figcaption>
              </figure>
            ))}
          </div>
          <h4>App icons</h4>
          <div class="icon-row">
            {urls.app.map((a) => (
              <figure key={a.size}>
                <img src={a.url} width={a.size} height={a.size} alt="" data-testid={`app-icon-${mode}`} />
                <figcaption>{APP_ICON_NAMES[a.size]}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
