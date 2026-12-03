// Separating the logo into shapes, correcting the split, tracing the
// shapes' outlines, fitting them, and flagging lettering by hand: the
// panel's buttons, and what's drawn over the picture to pick shapes, cut
// one, and show the lettering.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { VersionPicture } from '@logo-rewind/engine';
import { flagChoices, letteringBoxes, letteringLine, shapeAtPoint, shapeNames, type ShapesContent } from './fitted-shapes.ts';
import { pictureSize, pixelCanvas } from './picture.ts';
import { ACCENT, listNumbers, shapeAt, shapeCount, shapeOverlay, warningLines, type ShapeMapContent } from './shape-map.ts';

export interface ShapeToolsProps {
  picture: VersionPicture;
  /** On a shape map, the shapes selected, by number, in the order chosen. */
  selected: readonly number[];
  /** Whether a cut is being drawn across the one shape selected. */
  cutting: boolean;
  /** Whether the version's shapes are fitted: a fit made it or a version it was made from. */
  fitted: boolean;
  /** On fitted shapes, the shapes selected, by id, in the order chosen. */
  chosen: readonly string[];
  /** Whether a request is out: nothing new starts until it is answered. */
  busy: boolean;
  onSeparate: () => void;
  onMerge: () => void;
  onCut: (cutting: boolean) => void;
  onClear: () => void;
  onTrace: () => void;
  onFit: () => void;
  /** Flags the shapes chosen as lettering, or as not lettering. */
  onFlag: (lettering: boolean) => void;
}

export function ShapeTools({ picture, selected, cutting, fitted, chosen, busy, onSeparate, onMerge, onCut, onClear, onTrace, onFit, onFlag }: ShapeToolsProps) {
  const { content } = picture;
  // Counted once per map: it holds a number for every pixel.
  const n = useMemo(() => (content.kind === 'shape-map' ? shapeCount(content) : 0), [content]);
  if (content.kind === 'image') {
    return (
      <section class="shape-tools" aria-label="Shapes" data-testid="shape-tools">
        <h2>Shapes</h2>
        <p class="hint">Split the logo into its shapes and their paint. A large logo can take a minute.</p>
        <button type="button" data-testid="separate" disabled={busy} onClick={onSeparate}>
          Separate into shapes
        </button>
      </section>
    );
  }
  if (content.kind === 'shapes' && !fitted) {
    return (
      <section class="shape-tools" aria-label="Shapes" data-testid="shape-tools">
        <h2>Shapes</h2>
        <p data-testid="shape-count">{content.count === 1 ? '1 shape' : `${content.count} shapes`}</p>
        <p class="hint" data-testid="shape-hint">
          To merge or split shapes, go back to the shape map in the history, change it there, and trace again.
        </p>
        <div class="shape-trace">
          <p class="hint">Next, fit the outlines: lines, arcs and curves with as few points as they need. Lettering is found too.</p>
          <button type="button" data-testid="fit" disabled={busy} title="Redraw each outline with lines, arcs and curves" onClick={onFit}>
            Fit outlines
          </button>
        </div>
      </section>
    );
  }
  if (content.kind === 'shapes') {
    const can = flagChoices(content, chosen);
    return (
      <section class="shape-tools" aria-label="Shapes" data-testid="shape-tools">
        <h2>Shapes</h2>
        <p data-testid="shape-count">{content.count === 1 ? '1 shape' : `${content.count} shapes`}</p>
        <p data-testid="lettering">{letteringLine(content)}</p>
        {content.lettering.some((line) => line.length > 0) && <p class="hint">Lettering is tidied like any other shape, not matched to a font.</p>}
        <p class="hint" data-testid="shape-hint">
          {chosen.length ? `Selected: ${shapeNames(content, chosen)}.` : 'Click a shape to select it, and Shift-click to select more.'}
        </p>
        <div class="shape-actions">
          <button type="button" data-testid="flag-lettering" disabled={busy || !can.flag} title="Flag the selected shapes as lettering" onClick={() => onFlag(true)}>
            Flag as lettering
          </button>
          <button type="button" data-testid="unflag-lettering" disabled={busy || !can.unflag} title="Flag the selected shapes as not lettering" onClick={() => onFlag(false)}>
            Unflag
          </button>
          <button type="button" data-testid="clear-selection" disabled={!chosen.length} onClick={onClear}>
            Clear
          </button>
        </div>
        <p class="hint">To merge or split shapes, go back to the shape map in the history, change it there, then trace and fit again.</p>
      </section>
    );
  }
  if (content.kind !== 'shape-map') return null;
  const warnings = warningLines(content.warnings);
  return (
    <section class="shape-tools" aria-label="Shapes" data-testid="shape-tools">
      <h2>Shapes</h2>
      <p data-testid="shape-count">{n === 1 ? '1 shape' : `${n} shapes`}</p>
      {cutting ? (
        <p class="hint" data-testid="shape-hint">
          Drag a line across shape {selected[0]} where it should come apart.
        </p>
      ) : (
        <p class="hint" data-testid="shape-hint">
          {selected.length
            ? `Selected: ${selected.length === 1 ? 'shape' : 'shapes'} ${listNumbers([...selected].sort((a, b) => a - b))}.`
            : 'Click a shape to select it, and Shift-click to select more.'}
        </p>
      )}
      <div class="shape-actions">
        <button type="button" data-testid="merge" disabled={busy || cutting || selected.length < 2} title="Join the selected shapes into one" onClick={onMerge}>
          Merge
        </button>
        {cutting ? (
          <button type="button" data-testid="cancel-cut" onClick={() => onCut(false)}>
            Cancel
          </button>
        ) : (
          <button type="button" data-testid="split" disabled={busy || selected.length !== 1} title="Cut the selected shape apart" onClick={() => onCut(true)}>
            Split…
          </button>
        )}
        <button type="button" data-testid="clear-selection" disabled={!selected.length} onClick={onClear}>
          Clear
        </button>
      </div>
      <div class="shape-trace">
        <p class="hint">Once the shapes are right, trace their outlines.</p>
        <button type="button" data-testid="trace" disabled={busy || cutting} title="Draw each shape’s outline as a vector path" onClick={onTrace}>
          Trace outlines
        </button>
      </div>
      {warnings.length > 0 && (
        <ul class="warnings" data-testid="warnings">
          {warnings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface ShapeMapOverlayProps {
  picture: VersionPicture;
  /** The picture's content, its shape map. */
  content: ShapeMapContent;
  selected: readonly number[];
  cutting: boolean;
  /** A shape clicked: `add` when Shift was held, to add it to the selection or take it out. */
  onPick: (shape: number, add: boolean) => void;
  /** A cut drawn, from one point to another in logo coordinates. */
  onCutDrawn: (cut: [number, number][]) => void;
}

/** A canvas over a shape map's picture: outlines, the selection, the warnings' boxes, and the cut being drawn. */
export function ShapeMapOverlay({ picture, content, selected, cutting, onPick, onCutDrawn }: ShapeMapOverlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<{ from: [number, number]; to: [number, number] } | null>(null);
  const { width, height, scale } = pictureSize(picture);
  // Made once per map and selection, not on every move of a cut being drawn.
  const outlines = useMemo(() => pixelCanvas(shapeOverlay(content, selected)), [content, selected]);

  useLayoutEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    c.width = width;
    c.height = height;
    const { bounds } = content;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(outlines, bounds.x * scale, bounds.y * scale, bounds.width * scale, bounds.height * scale);
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#d06000';
    for (const w of content.warnings) for (const p of w.places) ctx.strokeRect(p.x * scale, p.y * scale, p.width * scale, p.height * scale);
    if (drag) {
      ctx.setLineDash([]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#b00020';
      ctx.beginPath();
      ctx.moveTo(drag.from[0] * scale, drag.from[1] * scale);
      ctx.lineTo(drag.to[0] * scale, drag.to[1] * scale);
      ctx.stroke();
    }
  }, [content, outlines, drag, width, height, scale]);

  /** The logo point under the pointer. */
  const at = (e: PointerEvent): [number, number] => {
    const rect = canvas.current!.getBoundingClientRect();
    return [((e.clientX - rect.left) * width) / rect.width / scale, ((e.clientY - rect.top) * height) / rect.height / scale];
  };

  return (
    <canvas
      ref={canvas}
      class={cutting ? 'overlay shapes cutting' : 'overlay shapes'}
      data-testid="shape-overlay"
      onPointerDown={(e) => {
        if (!cutting) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = at(e);
        setDrag({ from: p, to: p });
      }}
      onPointerMove={(e) => {
        if (drag) setDrag({ ...drag, to: at(e) });
      }}
      onPointerUp={(e) => {
        if (!cutting) {
          const [x, y] = at(e);
          const shape = shapeAt(content, x, y);
          if (shape) onPick(shape, e.shiftKey);
          return;
        }
        if (!drag) return;
        const to = at(e);
        setDrag(null);
        // A click, not a drag, draws no cut.
        if (Math.hypot(to[0] - drag.from[0], to[1] - drag.from[1]) * scale >= 4) onCutDrawn([drag.from, to]);
      }}
      onPointerCancel={() => setDrag(null)}
    />
  );
}

export interface ShapesOverlayProps {
  picture: VersionPicture;
  /** The picture's content, its shapes. */
  content: ShapesContent;
  /** The shapes selected, by id. */
  chosen: readonly string[];
  /** A shape clicked: `add` when Shift was held, to add it to the selection or take it out. Null when shapes can't be picked. */
  onPick: ((shape: string, add: boolean) => void) | null;
}

/** Over a version's shapes: a box round each line of lettering and, where shapes can be picked, the ones selected. */
export function ShapesOverlay({ picture, content, chosen, onPick }: ShapesOverlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, scale } = pictureSize(picture);
  const paths = useMemo(() => content.shapes.map((s) => new Path2D(s.d)), [content]);
  const boxes = useMemo(() => letteringBoxes(content), [content]);

  // Drawn again when the canvas comes on the page: it is there only while shapes can be picked.
  useLayoutEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    c.width = width;
    c.height = height;
    // From here on, coordinates are logo units, as the outlines are.
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const picked = new Set(chosen);
    ctx.lineWidth = 2 / scale;
    ctx.strokeStyle = `rgb(${ACCENT.join(' ')})`;
    ctx.fillStyle = `rgb(${ACCENT.join(' ')} / 0.43)`;
    content.shapes.forEach((s, i) => {
      if (!picked.has(s.id)) return;
      ctx.fill(paths[i]!, s.fillRule);
      ctx.stroke(paths[i]!);
    });
  }, [content, paths, chosen, width, height, scale, onPick !== null]);

  /** The frontmost shape under the pointer, tested on the overlay's own canvas pixels. */
  const shapeUnder = (e: PointerEvent) => {
    const c = canvas.current!;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const rect = c.getBoundingClientRect();
    const [x, y] = [((e.clientX - rect.left) * c.width) / rect.width, ((e.clientY - rect.top) * c.height) / rect.height];
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    return shapeAtPoint(content, (s, i) => ctx.isPointInPath(paths[i]!, x, y, s.fillRule));
  };

  return (
    <>
      {onPick && (
        <canvas
          ref={canvas}
          class="overlay shapes"
          data-testid="shapes-overlay"
          onPointerUp={(e) => {
            const shape = shapeUnder(e);
            if (shape) onPick(shape.id, e.shiftKey);
          }}
        />
      )}
      <div class="marks">
        {boxes.map((b, i) => (
          <div
            key={i}
            class="lettering-box"
            data-testid="lettering-box"
            role="img"
            aria-label="Lettering"
            style={{
              left: `${(b.x / picture.width) * 100}%`,
              top: `${(b.y / picture.height) * 100}%`,
              width: `${(b.width / picture.width) * 100}%`,
              height: `${(b.height / picture.height) * 100}%`,
            }}
          />
        ))}
      </div>
    </>
  );
}
