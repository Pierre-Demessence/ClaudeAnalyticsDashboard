import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Meter } from '@/dashboard/Meter';

const measure = { trackPx: 500, labelPx: (text: string) => text.length * 7 };

describe('meter', () => {
  // Testing Library only cleans up automatically with Vitest globals, which this project does not use.
  afterEach(cleanup);

  it('labels segments inside and the range under its bracket', () => {
    const { container } = render(
      <Meter estimated={false} forecast={{ high: 93, low: 76, median: 84, method: 'calibrated' }} measure={measure} used={62} />,
    );
    expect(container.querySelector('.meter-fill')?.textContent).toBe('used 62%');
    expect(container.querySelector('.meter-projection')?.textContent).toBe('projected 84%');
    expect(container.querySelector('.meter-range-label')?.textContent).toBe('likely 76–93%');
    expect(container.querySelector('.meter-outside')).toBeNull();
  });

  it('marks the part past the limit', () => {
    const { container } = render(
      <Meter estimated={false} forecast={{ high: 131, low: 104, median: 118, method: 'calibrated' }} measure={measure} used={81} />,
    );
    expect(container.querySelector('.meter-over')?.textContent).toBe('+18%');
    expect(container.querySelector('.meter-outside')?.textContent).toBe('projected 118%');
  });

  it('labels an empty used segment above the bar', () => {
    const { container } = render(<Meter estimated={false} measure={measure} used={0} />);
    expect(container.querySelector('.meter-outside')?.textContent).toBe('used 0%');
  });

  it('names the segments in a row under the bar when asked, with no label beside them', () => {
    const { container } = render(
      <Meter estimated={false} forecast={{ high: 142, low: 124, median: 132, method: 'calibrated' }} legend measure={measure} used={52} />,
    );
    expect([...container.querySelectorAll('.meter-legend li')].map(li => li.textContent)).toEqual([
      'used 52%',
      'projected 132% (likely 124–142%)',
      '+32% over the limit',
    ]);
    expect(container.querySelector('.meter-fill')?.textContent).toBe('');
    expect(container.querySelector('.meter-outside')).toBeNull();
    expect(container.querySelector('.meter-range')).not.toBeNull();
    expect(container.querySelector('.meter-range-label')).toBeNull();
  });
});
