import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { ShareImageData } from '@/dashboard/shareImageData';

import { ShareImage } from '@/dashboard/ShareImage';

afterEach(cleanup);

const DATES = '10 Sep – 9 Dec 2026';
const data: ShareImageData = {
  axis: [],
  bars: [[1]],
  dates: DATES,
  facts: [],
  figures: ['1', '2', '3'].map(value => ({ label: ['', `figure ${value}`], value })),
  from: '2026-09-10',
  models: [{ name: 'Opus', color: '--series-1', share: '100%' }],
  title: 'Last 3 months',
  to: '2026-12-09',
};

/** The line of dates and picked values as drawn, every character 10 wide: about 668 are left beside the title, 1088 under it. */
function noteOf(picked: string, pickedCounted = picked) {
  render(<ShareImage color={name => name} data={{ ...data, picked, pickedCounted }} fontCss="" label="Last 3 months" measure={text => text.length * 10} />);
  const note = screen.getByText(text => text.startsWith(DATES));
  return { text: note.textContent, x: note.getAttribute('x'), y: note.getAttribute('y') };
}

describe('share image', () => {
  it('writes the dates and what is picked beside the title', () => {
    expect(noteOf('Opus 5.5')).toMatchObject({ text: `${DATES}  ·  Opus 5.5`, y: '67' });
  });

  it('gives a line too long for that its own line, whole', () => {
    const picked = 'Entity-Cornponent-System-Eng…, Opus 5.5, Sonnet 5.5';
    expect(noteOf(picked, '1 project, Opus 5.5, Sonnet 5.5')).toEqual({ text: `${DATES}  ·  ${picked}`, x: '56', y: '97' });
  });

  it('counts projects and branches where their names fit no line, so that the models still show', () => {
    const counted = '3 projects, Opus 5.5, Sonnet 5.5, +2, 4 branches';
    expect(noteOf(`${'a-long-project-name, '.repeat(5)}Opus 5.5`, counted)).toEqual({ text: `${DATES}  ·  ${counted}`, x: '56', y: '97' });
  });
});
