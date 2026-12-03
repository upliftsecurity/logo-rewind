// Separating the logo into shapes, correcting the split, tracing the
// shapes' outlines, fitting them, flagging lettering by hand, repainting
// the shapes and painting them by hand: the panel's buttons, and what's
// drawn over the picture to pick shapes, cut one, and mark the lettering
// and complex shading.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Bounds, VersionPicture } from '@logo-rewind/engine';
import {
  complexBoxes,
  complexLine,
  flagChoices,
  letteringBoxes,
  letteringLine,
  paintChoices,
  shapeAtPoint,
  shapeNames,
  startingColor,
  type ShapesContent,
} from './fitted-shapes.ts';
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
  /** Whether the version's shapes are repainted: a repaint made it or a version it was made from. */
  repainted: boolean;
  /** On repainted shapes, whether the picture shows the flat version. */
  flat: boolean;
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
  onRepaint: () => void;
  /** Shows the version with its gradients, or flat. */
  onView: (flat: boolean) => void;
  /** Paints the shapes chosen with their gradients, or solid in their flat colours. */
  onPaint: (gradient: boolean) => void;
  /** Sets the flat colour of the shapes chosen, `#rrggbb`. */
  onFlatColor: (color: string) => void;
}

export function ShapeTools(props: ShapeToolsProps) {
  const { picture, selected, cutting, fitted, chosen, repainted, flat, busy, onSeparate, onMerge, onCut, onClear, onTrace, onFit, onFlag, onRepaint, onView, onPaint, onFlatColor } = props;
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
        {repainted && (
          <>
            <p data-testid="complex-shading">{complexLine(content)}</p>
            <fieldset class="view-switch" data-testid="view-switch">
              <legend>Show the logo</legend>
              <label>
                <input type="radio" name="paint-view" data-testid="view-gradient" checked={!flat} onChange={() => onView(false)} /> With its gradients
              </label>
              <label>
                <input type="radio" name="paint-view" data-testid="view-flat" checked={flat} onChange={() => onView(true)} /> Flat, one colour per shape
              </label>
            </fieldset>
          </>
        )}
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
        {repainted ? (
          <PaintByHand key={chosen.join(' ')} content={content} chosen={chosen} busy={busy} onPaint={onPaint} onFlatColor={onFlatColor} />
        ) : (
          <div class="shape-trace">
            <p class="hint">Next, repaint the shapes: each gets its colour or fade back, any glow is drawn over the shapes it lies on, and a flat version is kept for small sizes.</p>
            <button type="button" data-testid="repaint" disabled={busy} title="Paint each shape as it is painted in the original" onClick={onRepaint}>
              Repaint
            </button>
          </div>
        )}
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

interface PaintByHandProps {
  content: ShapesContent;
  chosen: readonly string[];
  busy: boolean;
  onPaint: (gradient: boolean) => void;
  onFlatColor: (color: string) => void;
}

/** Painting the shapes selected solid or with their gradients, and giving them a flat colour. Made again for each selection, starting from its first shape's flat colour. */
function PaintByHand({ content, chosen, busy, onPaint, onFlatColor }: PaintByHandProps) {
  const [color, setColor] = useState(() => startingColor(content, chosen));
  const can = paintChoices(content, chosen, color);
  const none = can.noGradient.length;
  return (
    <div class="paint-by-hand" data-testid="paint-by-hand">
      <p class="hint">Paint the shapes selected solid in their flat colours, or with their gradients, or give them a new flat colour.</p>
      <div class="shape-actions">
        <button type="button" data-testid="paint-solid" disabled={busy || !can.solid} title="Paint the selected shapes solid, each in its flat colour" onClick={() => onPaint(false)}>
          Paint solid
        </button>
        <button type="button" data-testid="paint-gradient" disabled={busy || !can.gradient} title="Paint the selected shapes with their gradients" onClick={() => onPaint(true)}>
          Paint with gradient
        </button>
      </div>
      {none > 0 && (
        <p class="hint" data-testid="no-gradient">
          {capitalise(shapeNames(content, can.noGradient))} {none === 1 ? 'has' : 'have'} no gradient to switch to.
        </p>
      )}
      <div class="shape-actions flat-color">
        <label>
          Flat colour{' '}
          <input type="color" data-testid="flat-color" value={color} disabled={!chosen.length} onInput={(e) => setColor(e.currentTarget.value)} />
        </label>
        <button type="button" data-testid="set-flat-color" disabled={busy || !can.color} title="Give the selected shapes this flat colour" onClick={() => onFlatColor(color)}>
          Set flat colour
        </button>
      </div>
    </div>
  );
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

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

/** Over a version's shapes: a box round each line of lettering and each shape flagged as complex shading and, where shapes can be picked, the ones selected. */
export function ShapesOverlay({ picture, content, chosen, onPick }: ShapesOverlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, scale } = pictureSize(picture);
  const paths = useMemo(() => content.shapes.map((s) => new Path2D(s.d)), [content]);
  const boxes = useMemo(() => letteringBoxes(content), [content]);
  const complex = useMemo(() => complexBoxes(content), [content]);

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
          <div key={`lettering-${i}`} class="lettering-box" data-testid="lettering-box" role="img" aria-label="Lettering" style={placed(b, picture)} />
        ))}
        {complex.map((b, i) => (
          <div key={`complex-${i}`} class="complex-box" data-testid="complex-mark" role="img" aria-label="Complex shading" style={placed(b, picture)} />
        ))}
      </div>
    </>
  );
}

/** Where a box in logo coordinates sits on the picture, as shares of its size. */
function placed(b: Bounds, picture: VersionPicture) {
  return {
    left: `${(b.x / picture.width) * 100}%`,
    top: `${(b.y / picture.height) * 100}%`,
    width: `${(b.width / picture.width) * 100}%`,
    height: `${(b.height / picture.height) * 100}%`,
  };
}
