import { expect, test } from 'vitest';
import type { PictureShape } from '@logo-rewind/engine';
import { flagChoices, letteringBoxes, letteringLine, shapeAtPoint, shapeNames, type ShapesContent } from './fitted-shapes.ts';

const shape = (id: string, label: number | null, x: number, y: number, size = 10): PictureShape => ({
  id,
  label,
  d: '',
  fillRule: 'nonzero',
  box: { x, y, width: size, height: size },
});

/** Shapes 2 to 4 in a row, shape 9 below them, an unlabelled shape at the back, and a glow-like shape with no box. */
const shapes = [shape('swash', null, 0, 0, 100), shape('shape-3', 3, 20, 0), shape('shape-2', 2, 0, 0), shape('shape-4', 4, 40, 2), shape('shape-9', 9, 5, 30), { ...shape('empty', null, 0, 0), box: null }];
const content = (lettering: string[][]): ShapesContent => ({ kind: 'shapes', svg: '', count: shapes.length, shapes, lettering });

test('shapes are named by their numbers in order, else by their ids', () => {
  expect(shapeNames(content([]), ['shape-4'])).toBe('shape 4');
  expect(shapeNames(content([]), ['shape-4', 'shape-2', 'shape-3', 'shape-2'])).toBe('shapes 2, 3 and 4');
  expect(shapeNames(content([]), ['swash', 'shape-9'])).toBe('shapes 9 and swash');
});

test('what the panel says about the lettering', () => {
  expect(letteringLine(content([]))).toBe('No shapes are flagged as lettering.');
  expect(letteringLine(content([['shape-2', 'shape-3', 'shape-4']]))).toBe('Lettering, boxed on the picture: shapes 2, 3 and 4.');
  expect(letteringLine(content([['shape-2', 'shape-3'], ['shape-9']]))).toBe('Lettering in 2 lines, boxed on the picture: shapes 2 and 3; shape 9.');
});

test('flagging is offered for shapes not yet lettering, unflagging for shapes that are', () => {
  const c = content([['shape-2', 'shape-3']]);
  expect(flagChoices(c, [])).toEqual({ flag: false, unflag: false });
  expect(flagChoices(c, ['shape-2'])).toEqual({ flag: false, unflag: true });
  expect(flagChoices(c, ['shape-9'])).toEqual({ flag: true, unflag: false });
  expect(flagChoices(c, ['shape-2', 'shape-9'])).toEqual({ flag: true, unflag: true });
});

test("each line of lettering is boxed round its shapes' boxes", () => {
  expect(letteringBoxes(content([['shape-2', 'shape-3', 'shape-4'], ['shape-9', 'empty'], ['empty']]))).toEqual([
    { x: 0, y: 0, width: 50, height: 12 },
    { x: 5, y: 30, width: 10, height: 10 },
  ]);
});

test('the shape under a point is the frontmost that holds it', () => {
  const c = content([]);
  const tried: string[] = [];
  const holds = (ids: string[]) => (s: PictureShape) => {
    tried.push(s.id);
    return ids.includes(s.id);
  };
  expect(shapeAtPoint(c, holds(['swash', 'shape-2']))?.id).toBe('shape-2');
  expect(tried).toEqual(['empty', 'shape-9', 'shape-4', 'shape-2']);
  expect(shapeAtPoint(c, holds([]))).toBeNull();
});
