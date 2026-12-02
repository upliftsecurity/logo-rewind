// A small XML reader and writer: enough for SVG files, with no DOM.

export interface XmlElement {
  type: 'element';
  name: string;
  attributes: Map<string, string>;
  children: XmlNode[];
}

export interface XmlText {
  type: 'text';
  text: string;
}

export type XmlNode = XmlElement | XmlText;

export class XmlError extends Error {
  readonly position: number;
  constructor(message: string, position: number) {
    super(`${message} at character ${position}`);
    this.name = 'XmlError';
    this.position = position;
  }
}

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y;
const SPACE = /\s*/y;

function decodeEntities(text: string, at: number): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code > 0x10ffff) throw new XmlError(`Bad character reference ${whole}`, at);
      return String.fromCodePoint(code);
    }
    switch (body) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        // Entities declared in a DOCTYPE aren't supported; keep them as written.
        return whole;
    }
  });
}

/** Parses an XML document and returns its root element. */
export function parseXml(source: string): XmlElement {
  let pos = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;

  const expect = (s: string) => {
    if (!source.startsWith(s, pos)) throw new XmlError(`Expected "${s}"`, pos);
    pos += s.length;
  };
  const skipTo = (s: string) => {
    const end = source.indexOf(s, pos);
    if (end < 0) throw new XmlError(`Unterminated markup, expected "${s}"`, pos);
    pos = end + s.length;
  };
  const skipSpace = () => {
    SPACE.lastIndex = pos;
    SPACE.exec(source);
    pos = SPACE.lastIndex;
  };
  const readName = () => {
    NAME.lastIndex = pos;
    const m = NAME.exec(source);
    if (!m) throw new XmlError('Expected a name', pos);
    pos = NAME.lastIndex;
    return m[0];
  };
  const addChild = (node: XmlNode) => {
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (node.type === 'element') {
      if (root) throw new XmlError('More than one root element', pos);
      root = node;
    } else if (node.text.trim() !== '') throw new XmlError('Text outside the root element', pos);
  };

  while (pos < source.length) {
    const lt = source.indexOf('<', pos);
    if (lt !== pos) {
      const end = lt < 0 ? source.length : lt;
      const raw = source.slice(pos, end);
      addChild({ type: 'text', text: decodeEntities(raw, pos) });
      pos = end;
      continue;
    }
    if (source.startsWith('<!--', pos)) {
      skipTo('-->');
    } else if (source.startsWith('<![CDATA[', pos)) {
      const start = pos + 9;
      skipTo(']]>');
      addChild({ type: 'text', text: source.slice(start, pos - 3) });
    } else if (source.startsWith('<?', pos)) {
      skipTo('?>');
    } else if (source.startsWith('<!DOCTYPE', pos) || source.startsWith('<!doctype', pos)) {
      // Skip the DOCTYPE, including an internal subset in [ ... ].
      let depth = 0;
      pos += 9;
      while (pos < source.length) {
        const ch = source[pos++];
        if (ch === '[') depth++;
        else if (ch === ']') depth--;
        else if (ch === '>' && depth <= 0) break;
      }
    } else if (source.startsWith('</', pos)) {
      pos += 2;
      const name = readName();
      skipSpace();
      expect('>');
      const open = stack.pop();
      if (!open || open.name !== name) throw new XmlError(`Unexpected closing tag </${name}>`, pos);
    } else {
      pos += 1;
      const el: XmlElement = { type: 'element', name: readName(), attributes: new Map(), children: [] };
      for (;;) {
        skipSpace();
        if (source.startsWith('/>', pos)) {
          pos += 2;
          addChild(el);
          break;
        }
        if (source[pos] === '>') {
          pos += 1;
          addChild(el);
          stack.push(el);
          break;
        }
        const attrName = readName();
        skipSpace();
        expect('=');
        skipSpace();
        const quote = source[pos];
        if (quote !== '"' && quote !== "'") throw new XmlError('Expected a quoted attribute value', pos);
        const end = source.indexOf(quote, pos + 1);
        if (end < 0) throw new XmlError('Unterminated attribute value', pos);
        if (el.attributes.has(attrName)) throw new XmlError(`Duplicate attribute ${attrName}`, pos);
        el.attributes.set(attrName, decodeEntities(source.slice(pos + 1, end), pos));
        pos = end + 1;
      }
    }
  }
  if (stack.length) throw new XmlError(`Unclosed element <${stack[stack.length - 1]!.name}>`, pos);
  if (!root) throw new XmlError('No root element', pos);
  return root;
}

export function escapeXml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
}

/** Writes an element and its children; children are indented one level per depth. */
export function writeXml(el: XmlElement, depth = 0): string {
  const pad = '  '.repeat(depth);
  let attrs = '';
  for (const [k, v] of el.attributes) attrs += ` ${k}="${escapeXml(v)}"`;
  if (el.children.length === 0) return `${pad}<${el.name}${attrs}/>`;
  if (el.children.every((c) => c.type === 'text')) {
    const text = el.children.map((c) => escapeXml((c as XmlText).text)).join('');
    return `${pad}<${el.name}${attrs}>${text}</${el.name}>`;
  }
  // Between child elements, whitespace-only text is layout; the indentation replaces it.
  const inner = el.children
    .filter((c) => c.type === 'element' || c.text.trim() !== '')
    .map((c) => (c.type === 'element' ? writeXml(c, depth + 1) : `${pad}  ${escapeXml(c.text)}`))
    .join('\n');
  return `${pad}<${el.name}${attrs}>\n${inner}\n${pad}</${el.name}>`;
}

/**
 * Builds an element; attributes whose value is undefined are left out.
 * Values are strings so numbers go through one formatter (see formatNumber).
 */
export function element(
  name: string,
  attributes: Record<string, string | undefined> = {},
  children: XmlNode[] = [],
): XmlElement {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(attributes)) if (v !== undefined) map.set(k, v);
  return { type: 'element', name, attributes: map, children };
}
