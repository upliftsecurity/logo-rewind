import { describe, expect, it } from 'vitest';
import { XmlError, colorToHex, parseCssColor, parseXml, writeXml } from '../src/index.ts';

describe('parseXml', () => {
  it('reads elements, attributes, text and entities', () => {
    const root = parseXml(`<?xml version="1.0"?>
      <!-- a comment -->
      <!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [ <!ENTITY ns "y"> ]>
      <svg a='1' b="&lt;&amp;&quot;&#65;&#x42;"><title>A &amp; B</title><g/><![CDATA[<raw>]]></svg>`);
    expect(root.name).toBe('svg');
    expect(root.attributes.get('a')).toBe('1');
    expect(root.attributes.get('b')).toBe('<&"AB');
    const [title, g, cdata] = root.children;
    expect(title).toMatchObject({ type: 'element', name: 'title', children: [{ type: 'text', text: 'A & B' }] });
    expect(g).toMatchObject({ type: 'element', name: 'g', children: [] });
    expect(cdata).toEqual({ type: 'text', text: '<raw>' });
  });

  it('rejects malformed XML', () => {
    expect(() => parseXml('<svg><g></svg>')).toThrow(XmlError);
    expect(() => parseXml('<svg a="1" a="2"/>')).toThrow(XmlError);
    expect(() => parseXml('<svg>')).toThrow(XmlError);
    expect(() => parseXml('<a/><b/>')).toThrow(XmlError);
    expect(() => parseXml('text')).toThrow(XmlError);
  });

  it('writes what it reads', () => {
    const src = '<svg a="&lt;1&gt;">\n  <g id="x"/>\n  <text>&amp;</text>\n</svg>';
    expect(writeXml(parseXml(src))).toBe(src);
  });
});

describe('colours', () => {
  it('reads the CSS forms SVG files use', () => {
    expect(parseCssColor('#FAF8F9')).toEqual({ color: { r: 250, g: 248, b: 249 }, alpha: 1 });
    expect(parseCssColor('#abc')).toEqual({ color: { r: 0xaa, g: 0xbb, b: 0xcc }, alpha: 1 });
    expect(parseCssColor('#11223380')).toEqual({ color: { r: 0x11, g: 0x22, b: 0x33 }, alpha: 128 / 255 });
    expect(parseCssColor('rgb(10, 20, 30)')).toEqual({ color: { r: 10, g: 20, b: 30 }, alpha: 1 });
    expect(parseCssColor('rgba(100%,0%,50%,0.25)')).toEqual({ color: { r: 255, g: 0, b: 128 }, alpha: 0.25 });
    expect(parseCssColor('rgb(1 2 3 / 50%)')).toEqual({ color: { r: 1, g: 2, b: 3 }, alpha: 0.5 });
    expect(parseCssColor('White')).toEqual({ color: { r: 255, g: 255, b: 255 }, alpha: 1 });
    expect(parseCssColor('transparent')?.alpha).toBe(0);
    expect(parseCssColor('none')).toBeNull();
    expect(parseCssColor('#12345')).toBeNull();
  });

  it('writes #rrggbb', () => {
    expect(colorToHex({ r: 1, g: 171, b: 255 })).toBe('#01abff');
  });
});
