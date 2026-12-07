import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TableScroll } from '@/dashboard/TableScroll';

function Table({ rows }: { rows: string[][] }) {
  return (
    <TableScroll>
      <table>
        <thead>
          <tr>
            <th>When</th>
            <th>Cost</th>
            <th><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row[0]}>
              <th scope="row">{row[0]}</th>
              <td>{row[1]}</td>
              <td><button type="button">Delete</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

const labels = (container: HTMLElement) => [...container.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.getAttribute('data-label')));

describe('table scroll', () => {
  afterEach(cleanup);

  it('puts each column head on the cells below it, and none where the head is only for screen readers', () => {
    const { container } = render(<Table rows={[['Mon', '$1'], ['Tue', '$2']]} />);
    expect(labels(container)).toEqual([['When', 'Cost', null], ['When', 'Cost', null]]);
  });

  it('marks the cells with no value, and only those', async () => {
    const empties = (container: HTMLElement) => [...container.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.hasAttribute('data-empty')));
    const { container, rerender } = render(<Table rows={[['Mon', ''], ['Tue', ' ']]} />);
    expect(empties(container)).toEqual([[false, true, false], [false, true, false]]);
    rerender(<Table rows={[['Mon', '$1'], ['Tue', '']]} />);
    await act(async () => Promise.resolve());
    expect(empties(container)).toEqual([[false, false, false], [false, true, false]]);
  });

  it('joins the heads of grouped columns, top row first', () => {
    const { container } = render(
      <TableScroll>
        <table>
          <thead>
            <tr>
              <th rowSpan={2}>Model</th>
              <th colSpan={2}>Opus</th>
              <th colSpan={2}>Haiku</th>
            </tr>
            <tr>
              <th>Hours</th>
              <th>Price</th>
              <th>Hours</th>
              <th>Price</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Fable</th>
              <td>3.5 h</td>
              <td>× 5.2</td>
              <td>31.8 h</td>
              <td>× 42.4</td>
            </tr>
          </tbody>
        </table>
      </TableScroll>,
    );
    expect(labels(container)).toEqual([['Model', 'Opus · Hours', 'Opus · Price', 'Haiku · Hours', 'Haiku · Price']]);
  });

  it('labels rows that appear later', async () => {
    const { container, rerender } = render(<Table rows={[['Mon', '$1']]} />);
    rerender(<Table rows={[['Mon', '$1'], ['Wed', '$3']]} />);
    await act(async () => Promise.resolve());
    expect(labels(container)).toEqual([['When', 'Cost', null], ['When', 'Cost', null]]);
  });
});
