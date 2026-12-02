import { describe, expect, it } from 'vitest';
import { sizeSvg } from '../src/index.ts';

describe('sizeSvg', () => {
  it('replaces or adds the root size, and nothing else', () => {
    expect(sizeSvg('<svg width="1" viewBox="0 0 1 1" height=\'2\'><rect width="3"/></svg>', 7, 8)).toBe(
      '<svg width="7" height="8" viewBox="0 0 1 1"><rect width="3"/></svg>',
    );
    expect(sizeSvg('<?xml version="1.0"?><svg viewBox="0 0 1 1"/>', 3, 4)).toBe('<?xml version="1.0"?><svg width="3" height="4" viewBox="0 0 1 1"/>');
  });
});
