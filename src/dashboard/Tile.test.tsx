import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { Tile } from '@/dashboard/Tile';
import { TipProvider } from '@/dashboard/Tip';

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

  it('adds the classes it is given', () => {
    const { container } = render(<Tile className="tile-used" label="Used" tone="good" value="40%" />);
    expect(container.querySelector('.tile')!.className).toBe('tile tile-good tile-used');
  });
});

describe('tile hint', () => {
  afterEach(cleanup);

  it('puts an info icon beside the label only when it has a hint', () => {
    const { container } = render(
      <TipProvider>
        <Tile hint="Median of finished windows." label="Median peak" value="58%" />
        <Tile label="Sessions" value="17" />
      </TipProvider>,
    );
    const [peak, sessions] = [...container.querySelectorAll('.tile')];
    expect(peak!.querySelector('.tile-label button')!.getAttribute('aria-label')).toBe('About median peak');
    expect(sessions!.querySelector('button')).toBeNull();
  });
});
