// The colours of a sheet's lines, as BG Stats writes them, and text that can be read on them.

/** "#rrggbb", or null for anything that is not `#rgb` or `#rrggbb`, with or without "#". */
export function readColour(text: string | null | undefined): string | null {
  const found = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((text ?? "").trim())?.[1];
  if (!found) return null;
  const six = found.length === 3 ? [...found].map((digit) => digit + digit).join("") : found;
  return `#${six.toLowerCase()}`;
}

function luminance(colour: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** How to draw a line's chip, or null without a colour. The text has at least 4.5 : 1. */
export function chip(
  color: string | null,
  textColor: string | null,
): { background: string; color: string } | null {
  const background = readColour(color);
  if (!background) return null;
  const text = readColour(textColor);
  if (text && contrast(background, text) >= 4.5) return { background, color: text };
  const black = contrast(background, "#000000") >= contrast(background, "#ffffff");
  return { background, color: black ? "#000000" : "#ffffff" };
}
