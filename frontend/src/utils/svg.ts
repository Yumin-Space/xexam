// Making SVG elements: the helper of all drawn pictures and charts
const SVGNS = 'http://www.w3.org/2000/svg';

export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: Node[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
}

/** The two strokes of a sketched line: the first firm, the second a lighter retrace */
export const strokes = (ds: readonly string[], cls: string): SVGPathElement[] =>
  ds.flatMap((d, i) => (d ? [svg('path', { d, class: `${cls} dash-s${i + 1}` })] : []));
