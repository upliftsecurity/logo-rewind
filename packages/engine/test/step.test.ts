import { describe, expect, it } from 'vitest';
import { StepRegistry, createDocument, createImage, type LogoDocument, type Step } from '../src/index.ts';

// A toy step kind: sets the background colour.
const setBackground = {
  kind: 'set-background',
  run(input: LogoDocument, params: { hex: string }): LogoDocument {
    const n = parseInt(params.hex.slice(1), 16);
    return { ...input, background: { r: n >> 16, g: (n >> 8) & 255, b: n & 255 } };
  },
};

describe('steps', () => {
  const registry = new StepRegistry().register(setBackground);
  const start = createDocument(createImage(2, 2, [0, 0, 0, 255]), 'v0');

  it('records a step with its input and output versions', () => {
    const { step, document } = registry.apply('set-background', { hex: '#ff0080' }, start, 'v1');
    expect(step).toEqual({ kind: 'set-background', params: { hex: '#ff0080' }, input: 'v0', output: 'v1' });
    expect(document.version).toBe('v1');
    expect(document.background).toEqual({ r: 255, g: 0, b: 128 });
    expect(start.background).toBeNull();
  });

  it('replays a recorded step, including one that went through JSON', () => {
    const { step, document } = registry.apply('set-background', { hex: '#123456' }, start, 'v1');
    const saved = JSON.parse(JSON.stringify(step)) as Step;
    expect(registry.replay(saved, start)).toEqual(document);
  });

  it('branches: a second step from an older version gives a separate line', () => {
    const a = registry.apply('set-background', { hex: '#000001' }, start, 'a1');
    const b = registry.apply('set-background', { hex: '#000002' }, start, 'b1');
    expect(a.step.input).toBe('v0');
    expect(b.step.input).toBe('v0');
    expect(a.document.background).not.toEqual(b.document.background);
  });

  it('refuses to replay a step on the wrong version, an unknown kind, or a reused version id', () => {
    const { step } = registry.apply('set-background', { hex: '#123456' }, start, 'v1');
    expect(() => registry.replay(step, { ...start, version: 'other' })).toThrow(/runs on version v0/);
    expect(() => registry.apply('nope', null, start, 'v2')).toThrow(/Unknown step kind/);
    expect(() => registry.apply('set-background', { hex: '#000000' }, start, 'v0')).toThrow(/new version id/);
    expect(() => registry.register(setBackground)).toThrow(/already registered/);
  });

  it('keeps its own copy of the params', () => {
    const params = { hex: '#000000' };
    const { step } = registry.apply('set-background', params, start, 'v1');
    params.hex = '#ffffff';
    expect(step.params).toEqual({ hex: '#000000' });
  });
});
