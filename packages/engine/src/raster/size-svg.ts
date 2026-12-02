/**
 * Gives the root <svg> element the target size, so a rasterizer draws the
 * SVG as vectors at that size rather than drawing it small and scaling the
 * pixels up. Every Rasterizer uses it, so Node and the browser size SVGs
 * alike.
 */
export function sizeSvg(svg: string, width: number, height: number): string {
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) throw new Error('No <svg> element');
  const tag = open[0]
    .replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/g, '')
    .replace(/^<svg\b/, `<svg width="${width}" height="${height}"`);
  return svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length);
}
