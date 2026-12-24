/** What the share images have in common: their margins, and how their text is placed. */
import type { Measure } from '@/dashboard/sharePng';

import { IMAGE_WIDTH } from '@/dashboard/sharePng';

import brand from '../../brand.json';

export const LEFT = 56;
export const RIGHT = IMAGE_WIDTH - LEFT;
export const INNER = RIGHT - LEFT;
/** How far below the top of a line of text its baseline sits, as a share of the size. */
export const BASELINE = 0.85;
/** The letter spacing of the large figures, as a share of their size. */
export const SPACED = -0.045;

/** The title's line. */
export const TITLE_STYLE = { size: 30, spacing: -0.02, weight: 700 };
export const TITLE_BASELINE = 67;
export const NOTE_SIZE = 21;

/** The size, weight and letter spacing (a share of the size) a text is drawn in. */
export interface TextStyle {
  size: number;
  spacing?: number;
  weight?: number;
}

export const textWidth = (text: string, { size, spacing = 0, weight = 400 }: TextStyle, measure: Measure) => measure(text, size, weight) + spacing * size * text.length;

/** `text`, cut with an ellipsis where it would be wider than `room`. */
export function fit(text: string, room: number, style: TextStyle, measure: Measure): string {
  if (textWidth(text, style, measure) <= room)
    return text;
  let shown = text;
  while (shown.length > 0 && textWidth(`${shown}…`, style, measure) > room)
    shown = shown.slice(0, -1);
  return `${shown.trimEnd()}…`;
}

/** Where a line beside the title starts, and the room it has before the dashboard's name. */
export function besideTitle(title: string, measure: Measure): { room: number; x: number } {
  const width = textWidth(title, TITLE_STYLE, measure);
  return { room: INNER - width - 14 - measure(brand.name, NOTE_SIZE, 400) - 24, x: LEFT + width + 14 };
}
