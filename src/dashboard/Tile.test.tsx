import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Tile } from '@/dashboard/Tile';

describe('tile', () => {
  afterEach(cleanup);

  it('shows its label, value and foot', () => {
    const { container } = render(<Tile foot="1 blocked" label="Sessions" value="8" />);
    expect(container.querySelector('.tile-label')!.textContent).toBe('Sessions');
    expect(container.querySelector('.tile-value')!.textContent).toBe('8');
    expect(container.querySelector('.tile-foot')!.textContent).toBe('1 blocked');
  });

  it('leaves out an empty foot', () => {
    const { container } = render(<Tile label="Messages" value="8,775" />);
    expect(container.querySelector('.tile-foot')).toBeNull();
  });

  it('tints for a verdict, but not for plain information', () => {
    const { container } = render(
      <>
        <Tile label="a" tone="cap" value="1" />
        <Tile label="b" tone="info" value="2" />
      </>,
    );
    const [cap, info] = [...container.querySelectorAll('.tile')];
    expect(cap!.className).toContain('tile-cap');
    expect(info!.className).toBe('tile');
  });
});
