// The font the dashboard bundles, inlined into the image: a detached SVG loads none of the page's.
import latinExtUrl from '@fontsource-variable/figtree/files/figtree-latin-ext-wght-normal.woff2?url';
import latinUrl from '@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url';

/** The image's size on screen and in the SVG's own units; the saved PNG is twice that. */
export const IMAGE_WIDTH = 1200;
export const IMAGE_HEIGHT = 630;
const PNG_SCALE = 2;

/** The image's own family name, so its `@font-face` changes nothing on the page around the preview. */
export const IMAGE_FONT = 'CcaImage';

/** The ranges of the two files, as the font's package declares them. */
const FACES = [
  { range: 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF', url: latinExtUrl },
  { range: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD', url: latinUrl },
];

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The font could not be read'));
    reader.readAsDataURL(blob);
  });
}

/** The `@font-face` rules the image carries, its files inlined. */
export async function loadImageFont(): Promise<string> {
  const rules = await Promise.all(FACES.map(async ({ range, url }) => {
    const response = await fetch(url);
    if (!response.ok)
      throw new Error(`The font file answered ${response.status}`);
    const source = await dataUrl(await response.blob());
    return `@font-face{font-family:'${IMAGE_FONT}';font-style:normal;font-weight:300 900;src:url(${source}) format('woff2');unicode-range:${range}}`;
  }));
  // The page's copy of the same files, which the text is measured with.
  await Promise.all(['400 22px', '700 108px'].map(font => document.fonts?.load(`${font} "Figtree Variable"`)));
  return rules.join('');
}

/** The width of `text` in the image's font, in the SVG's units. */
export type Measure = (text: string, size: number, weight: number) => number;

/** A rough width where no canvas can measure. */
const ROUGH_WIDTH = 0.55;

let context: CanvasRenderingContext2D | null | undefined;

export const measureText: Measure = (text, size, weight) => {
  context ??= document.createElement('canvas').getContext('2d');
  if (!context)
    return text.length * size * ROUGH_WIDTH;
  context.font = `${weight} ${size}px "Figtree Variable", sans-serif`;
  // The image sets its digits to one width; a canvas cannot, so every digit is measured as a zero.
  return context.measureText(text.replace(/\d/g, '0')).width;
};

/** The colors the image is drawn in, as the theme shown gives them: a detached SVG sees no CSS variable. */
export function imageColors(): (variable: string) => string {
  const style = getComputedStyle(document.documentElement);
  return (variable) => {
    const value = style.getPropertyValue(variable.replace(/^var\((.*)\)$/, '$1')).trim();
    return value || variable;
  };
}

/** The SVG shown, drawn as a PNG of twice its size. */
export async function svgToPng(svg: SVGSVGElement): Promise<Blob> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(IMAGE_WIDTH * PNG_SCALE));
  copy.setAttribute('height', String(IMAGE_HEIGHT * PNG_SCALE));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = IMAGE_WIDTH * PNG_SCALE;
    canvas.height = IMAGE_HEIGHT * PNG_SCALE;
    const target = canvas.getContext('2d');
    if (!target)
      throw new Error('No canvas to draw on');
    target.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The image could not be encoded'))), 'image/png');
    });
  }
  finally {
    URL.revokeObjectURL(url);
  }
}
