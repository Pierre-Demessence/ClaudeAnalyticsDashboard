import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { UserKind } from '@/core/year';
import type { HoursImageData, KindCard } from '@/dashboard/yearData';

import { HoursImage, KindImage, NumbersImage, ProjectsImage } from '@/dashboard/YearImages';

afterEach(cleanup);

/** Every character half as wide as its size. */
const image = { label: 'image', color: (name: string) => name, measure: (text: string, size: number) => text.length * size / 2 };
const RIGHT = 1144;
const number = (element: Element, name: string) => Number(element.getAttribute(name));

describe('image of the projects', () => {
  it('cuts a long name before its share, and draws each bar as a part of the first', () => {
    const projects = [
      { id: 'a', name: 'a-project-with-a-very-long-name-indeed', share: '60%', total: '6m', width: 1 },
      { id: 'b', name: 'tool', share: '30%', total: '3m', width: 0.5 },
    ];
    const { container } = render(<ProjectsImage {...image} data={{ dates: '2026', projects, title: 'Top projects' }} />);
    const name = screen.getByText(/^a-project/).textContent!;
    expect(name).toMatch(/…$/);
    expect(56 + name.length * 58 * (0.5 - 0.03)).toBeLessThan(RIGHT - 150 - 3 * 58 * (0.5 - 0.03));
    expect(screen.getByText('tool')).toBeTruthy();
    expect([...container.querySelectorAll('rect[fill="--series-1"]')].map(bar => number(bar, 'width'))).toEqual([1088, 544]);
  });
});

describe('image of the hours', () => {
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const data: HoursImageData = { dates: '2026', hours, title: 'Hours' };
  const bars = (container: HTMLElement) => [...container.querySelectorAll('rect[fill="--series-1"]')];

  it('is the hours alone, every one drawn solid', () => {
    const { container } = render(<HoursImage {...image} data={data} />);
    expect(number(bars(container)[23]!, 'height')).toBe(410);
    expect(bars(container).every(bar => !bar.hasAttribute('fill-opacity'))).toBe(true);
  });

  it('draws no bar for a year whose hours are all empty', () => {
    const { container } = render(<HoursImage {...image} data={{ ...data, hours: hours.map(() => 0) }} />);
    expect(bars(container).every(bar => number(bar, 'height') === 0)).toBe(true);
  });
});

describe('image of the kind of user', () => {
  const drawing = { blocks: [{ bottom: 0, height: 100, left: 0, width: 50 }, { bottom: 0, height: 50, left: 50, soft: true as const, width: 50 }] };
  const card = (id: UserKind, name: string): KindCard => ({ id, name, line: `The line of ${name}.`, proof: { drawing, figure: `${name} figure`, words: 'of the tokens' } });
  const allRounder: KindCard = { id: 'all-rounder', name: 'All-rounder', line: 'A bit of everything, at any hour.' };
  const show = (kinds: KindCard[]) => render(<KindImage {...image} data={{ dates: '2026', kinds, title: 'Kind of user' }} />).container;
  /** The solid and the lighter blocks of every drawing, by their width. */
  const widths = (container: HTMLElement) => [...container.querySelectorAll('rect[fill="--series-1"]')].map(block => number(block, 'width'));
  const texts = (container: HTMLElement) => [...container.querySelectorAll('text')].map(text => text.textContent);
  const divider = (container: HTMLElement) => container.querySelector('rect[fill="--nav-border"]');

  it('draws the main kind with its line, and the other traits by their figures alone', () => {
    const container = show([card('conductor', 'Conductor'), card('night-owl', 'Night owl'), card('marathoner', 'Marathoner')]);
    expect(texts(container).slice(3)).toEqual(['Conductor', 'The line of Conductor.', 'Conductor figure of the tokens', 'Night owl', 'Night owl figure of the tokens', 'Marathoner', 'Marathoner figure of the tokens']);
    // The main drawing alone, over the width of the image.
    expect(widths(container)).toEqual([544, 544]);
    expect(divider(container)).toBeTruthy();
  });

  it('draws the two kinds an All-rounder nears', () => {
    const container = show([allRounder, card('nine-to-fiver', 'Almost nine-to-fiver'), card('juggler', 'Almost juggler')]);
    expect(texts(container).slice(3, 6)).toEqual(['All-rounder', 'A bit of everything, at any hour.', 'Almost nine-to-fiver']);
    expect(widths(container)).toEqual([262, 262, 262, 262]);
  });

  it('gives a kind alone the whole height, with no line under it', () => {
    const alone = show([card('night-owl', 'Night owl')]);
    const [first] = alone.querySelectorAll('rect[fill="--series-1"]');
    expect(number(first!, 'y') + number(first!, 'height')).toBe(554);
    expect(divider(alone)).toBeNull();
    cleanup();
    const nothing = show([allRounder]);
    expect(texts(nothing).slice(3)).toEqual(['All-rounder', 'A bit of everything, at any hour.']);
    expect(widths(nothing)).toEqual([]);
    expect(divider(nothing)).toBeNull();
  });
});

describe('image of the numbers', () => {
  it('shrinks them all alike until the longest fits beside its words', () => {
    const numbers = [{ label: 'lines added', value: '1,284,300' }, { label: 'lines removed', value: '12,131,250' }];
    render(<NumbersImage {...image} data={{ dates: '2026', numbers, title: 'Numbers' }} />);
    const [added, removed] = numbers.map(({ value }) => number(screen.getByText(value), 'font-size'));
    expect(added).toBe(removed);
    expect(added).toBeLessThan(78);
    const words = screen.getByText('lines removed');
    expect(number(words, 'x') + words.textContent!.length * 13.5).toBeLessThanOrEqual(RIGHT + 0.01);
  });
});
