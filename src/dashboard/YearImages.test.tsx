import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { HoursImageData } from '@/dashboard/yearData';

import { HoursImage, NumbersImage, ProjectsImage } from '@/dashboard/YearImages';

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

  it('draws the hours of the kind solid, under its name', () => {
    const { container } = render(<HoursImage {...image} data={{ ...data, kind: { id: 'night-owl', label: 'Night owl', why: ['33% of the tokens', 'between 00:00 and 05:00'] }, marked: [0, 5] }} />);
    expect(screen.getByText('Night owl')).toBeTruthy();
    expect(bars(container).map(bar => number(bar, 'fill-opacity') === 1)).toEqual(hours.map(hour => hour < 5));
    expect(number(bars(container)[23]!, 'height')).toBe(262);
  });

  it('keeps the longest kind and what earns it inside the image', () => {
    // As wide as bold letters are.
    render(<HoursImage {...image} measure={(text, size) => text.length * size * 0.6} data={{ ...data, kind: { id: 'one-model', label: 'One-model fan', why: ['100% of the tokens', 'on Sonnet'] } }} />);
    const why = screen.getByText('100% of the tokens');
    expect(number(screen.getByText('One-model fan'), 'font-size')).toBeLessThan(112);
    expect(number(why, 'x') + why.textContent!.length * 28 * 0.6).toBeLessThanOrEqual(RIGHT);
  });

  it('is the hours alone, taller, without a kind', () => {
    const { container } = render(<HoursImage {...image} data={data} />);
    expect(number(bars(container)[23]!, 'height')).toBe(410);
    expect(bars(container).every(bar => number(bar, 'fill-opacity') < 1)).toBe(true);
  });

  it('draws no bar for a year whose hours are all empty', () => {
    const { container } = render(<HoursImage {...image} data={{ ...data, hours: hours.map(() => 0) }} />);
    expect(bars(container).every(bar => number(bar, 'height') === 0)).toBe(true);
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
