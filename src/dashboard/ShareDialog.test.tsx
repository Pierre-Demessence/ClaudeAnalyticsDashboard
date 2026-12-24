import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { ShareRequest } from '@/dashboard/ShareDialog';
import type { PickedFilters } from '@/dashboard/tabs';

import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { rangeContext } from '@/dashboard/history';
import { ShareDialog } from '@/dashboard/ShareDialog';
import { ToastProvider } from '@/dashboard/Toasts';

/** Wednesday 9 Dec 2026. */
const NOW = Date.parse('2026-12-09T12:00:00Z');
const CWD = 'S:\\Dev\\secret-app';

function rec(key: string, day: string): UsageRecord {
  return { cacheRead: 600_000, cacheWrite1h: 0, cacheWrite5m: 200_000, cwd: CWD, input: 100_000, key, model: 'claude-opus-5-5', output: 100_000, project: 'p', sessionId: `s-${key}`, ts: `${day}T10:00:00Z` };
}

const input: SummaryInput = {
  endpointEnabled: false,
  events: [],
  limitThreshold: 95,
  now: NOW,
  planHistory: [],
  records: [rec('a', '2026-12-08'), rec('b', '2026-12-09')],
  snapshots: [],
  timeZone: 'UTC',
  titles: { 's-a': { title: 'secret title' } },
};

const ctx = rangeContext({ ...buildSummary(input), status: {} });

/** The last image drawn, as the canvas would be given it. */
let serialized = '';
let written: ClipboardItem[] = [];
let downloads: { href: string; name: string }[] = [];
let requests: string[] = [];
let refuseCopy = false;
let fontFails = false;

beforeEach(() => {
  serialized = '';
  written = [];
  downloads = [];
  requests = [];
  refuseCopy = false;
  fontFails = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url);
    if (!url.startsWith('/api/range'))
      return fontFails ? new Response(null, { status: 404 }) : { ok: true, blob: async () => new Blob(['font-bytes']) };
    const params = new URL(url, 'http://localhost').searchParams;
    const filter = { models: params.getAll('model'), projects: params.getAll('project') };
    return Response.json(buildRanged(input, { from: Number(params.get('from')), to: Number(params.get('to')) }, { models: filter.models.length ? filter.models : undefined, projects: filter.projects.length ? filter.projects : undefined }, { view: params.get('view') as 'share' | 'year' }));
  }));
  const drawing = { font: '', drawImage: () => {}, measureText: (text: string) => ({ width: text.length * 10 }) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => drawing as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['png'], { type: 'image/png' })));
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  URL.createObjectURL = vi.fn(() => 'blob:image');
  URL.revokeObjectURL = vi.fn();
  const serialize = XMLSerializer.prototype.serializeToString;
  vi.spyOn(XMLSerializer.prototype, 'serializeToString').mockImplementation(function (this: XMLSerializer, node) {
    serialized = serialize.call(this, node);
    return serialized;
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href });
  });
  vi.stubGlobal('ClipboardItem', class {
    readonly items: Record<string, Blob>;
    constructor(items: Record<string, Blob>) {
      this.items = items;
    }
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async (items: ClipboardItem[]) => {
        if (refuseCopy)
          throw new DOMException('Refused', 'NotAllowedError');
        written.push(...items);
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function open({ anonymous = false, filters, phone = false, ...shared }: { anonymous?: boolean; filters?: PickedFilters; phone?: boolean } & Pick<ShareRequest, 'achievements' | 'year'> = {}) {
  const onClearFilters = vi.fn();
  const request: ShareRequest = { anonymous, choice: { back: 0, kind: 'preset', preset: '4weeks' }, ctx, filters, generatedAt: new Date(NOW).toISOString(), onClearFilters, ...shared };
  const dialog = (generatedAt: string) => (
    <ToastProvider>
      <ShareDialog onClose={() => {}} open phone={phone} request={{ ...request, generatedAt }} />
    </ToastProvider>
  );
  const { rerender } = render(dialog(request.generatedAt));
  return { onClearFilters, reload: (generatedAt: string) => rerender(dialog(generatedAt)) };
}

const hideNames = () => screen.findByRole('switch', { name: 'Hide names' });
const image = () => screen.getByRole('img', { name: /Last 4 weeks/ });
/** The button, once the PNG is made. */
async function ready(name: string) {
  const button = await screen.findByRole<HTMLButtonElement>('button', { name });
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}

describe('share dialog', () => {
  it('shows the image and saves it as a PNG named by the period', async () => {
    open();
    fireEvent.click(await ready('Download'));
    expect(image().textContent).toContain('Top project');
    expect(image().textContent).toContain('secret-app');
    expect(downloads).toEqual([{ name: expect.stringMatching(/^claude-usage-2026-\d\d-\d\d-2026-\d\d-\d\d\.png$/), href: 'blob:image' }]);
  });

  it('reads the period again once the dashboard has new data', async () => {
    const { reload } = open();
    await ready('Download');
    const ranges = () => requests.filter(url => url.startsWith('/api/range')).length;
    expect(ranges()).toBe(1);
    const drawn = vi.mocked(HTMLCanvasElement.prototype.toBlob).mock.calls.length;
    reload(new Date(NOW + 60_000).toISOString());
    await waitFor(() => expect(ranges()).toBe(2));
    // The image of the new answer is drawn before the test takes the canvas away.
    await waitFor(() => expect(vi.mocked(HTMLCanvasElement.prototype.toBlob).mock.calls.length).toBeGreaterThan(drawn));
    await ready('Download');
  });

  it('copies the same PNG and says so', async () => {
    open();
    fireEvent.click(await ready('Copy'));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(written).toHaveLength(1);
    expect((written[0] as unknown as { items: Record<string, Blob> }).items['image/png']!.type).toBe('image/png');
  });

  it('says to download when the browser refuses the copy', async () => {
    refuseCopy = true;
    open();
    fireEvent.click(await ready('Copy'));
    expect(await screen.findByText('Your browser refused the copy. Download the image instead.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });

  it('sends nothing but the range request and the font files', async () => {
    open();
    fireEvent.click(await ready('Download'));
    fireEvent.click(await ready('Copy'));
    expect(requests.filter(url => url.startsWith('/api/range'))).toHaveLength(1);
    expect(requests.filter(url => !url.startsWith('/api/range'))).toEqual([expect.stringContaining('figtree-latin-ext'), expect.stringContaining('figtree-latin-wght')]);
  });

  it('carries its font in the exported SVG', async () => {
    open();
    await ready('Download');
    expect(serialized).toMatch(/@font-face\{font-family:'CcaImage'.*src:url\(data:/);
    expect(serialized).toContain('width="2400"');
  });

  it.each([
    ['names shown', false],
    ['names hidden', true],
  ])('starts as the dashboard does, with %s, and changes the image alone', async (_, anonymous) => {
    open({ anonymous });
    const toggle = await hideNames() as HTMLInputElement;
    expect(toggle.checked).toBe(anonymous);
    expect(image().textContent!.includes('secret-app')).toBe(!anonymous);

    fireEvent.click(toggle);
    expect(toggle.checked).toBe(!anonymous);
    expect(image().textContent!.includes('secret-app')).toBe(anonymous);
    expect(localStorage.length).toBe(0);
    expect(requests.filter(url => url.startsWith('/api/range'))).toHaveLength(1);
  });

  it('exports no name with names hidden', async () => {
    open({ anonymous: true });
    await ready('Download');
    expect(serialized).toContain('<svg');
    expect(serialized).not.toContain('secret');
  });

  it('makes the PNG again when the switch changes the image', async () => {
    open();
    await ready('Download');
    expect(serialized).toContain('secret-app');
    fireEvent.click(await hideNames());
    await waitFor(() => expect(serialized).not.toContain('secret-app'));
    await ready('Copy');
  });

  it('says the image could not be made, and offers neither button', async () => {
    fontFails = true;
    open();
    expect(await screen.findByText('The image could not be made.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Copy|Download/ })).toBeNull();
  });

  it('says filters matching nothing as Tokens does, with a way to clear them', async () => {
    const { onClearFilters } = open({ filters: { projects: ['nothing'] } });
    expect(await screen.findByText('No usage matches these filters.')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy|Download/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClearFilters).toHaveBeenCalledOnce();
  });

  it('is a sheet on a phone, with the same content', async () => {
    open({ phone: true });
    await ready('Download');
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: /Last 4 weeks/ })).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByRole('switch', { name: 'Hide names' })).toBeTruthy();
  });
});

describe('share dialog of a year', () => {
  const small = (name: string) => within(screen.getByRole('group', { name: 'Image' })).getByRole('button', { name });

  it('shows the image picked among the small ones, and copies and saves that one', async () => {
    open({ year: 2026 });
    await ready('Download');
    expect(within(screen.getByRole('group', { name: 'Image' })).getAllByRole('button').map(button => button.textContent)).toEqual([expect.stringMatching(/Year$/), expect.stringMatching(/Kind of user$/), expect.stringMatching(/Projects$/), expect.stringMatching(/Hours$/), expect.stringMatching(/Numbers$/)]);
    expect(small('Year').getAttribute('aria-pressed')).toBe('true');
    // The small pictures repeat the large one: only that one is read out.
    expect(screen.getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^2026: /)]);

    for (const [name, title, file] of [['Kind of user', 'Kind of user', 'kind'], ['Projects', 'Top project', 'projects'], ['Hours', 'Hours', 'hours'], ['Numbers', 'Numbers', 'numbers'], ['Year', '2026', 'usage']] as const) {
      fireEvent.click(small(name));
      expect(small(name).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getByRole('img', { name: new RegExp(`^${title}: `) })).toBeTruthy();
      await waitFor(() => expect(serialized).toContain(`>${title}</text>`));
      expect(serialized).toContain('@font-face');
      fireEvent.click(await ready('Download'));
      expect(downloads.at(-1)!.name).toMatch(new RegExp(`^claude-${file}-2026-12-08-2026-12-09\\.png$`));
      fireEvent.click(await ready('Copy'));
      expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    }
    expect(written).toHaveLength(5);
    expect(requests.filter(url => url.startsWith('/api/range'))).toHaveLength(1);
  });

  it('keeps Copy and Download off until the PNG of the image picked is made', async () => {
    open({ year: 2026 });
    await ready('Download');
    let made: BlobCallback | undefined;
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(done => (made = done));
    fireEvent.click(small('Hours'));
    await waitFor(() => expect(made).toBeDefined());
    const disabled = () => ['Copy', 'Download'].map(name => screen.getByRole<HTMLButtonElement>('button', { name }).disabled);
    expect(disabled()).toEqual([true, true]);
    made!(new Blob(['hours'], { type: 'image/png' }));
    await waitFor(() => expect(disabled()).toEqual([false, false]));
  });

  it('hides the names of every image at once', async () => {
    open({ anonymous: true, year: 2026 });
    for (const name of ['Year', 'Kind of user', 'Projects', 'Hours', 'Numbers']) {
      serialized = '';
      if (name !== 'Year') {
        await ready('Download');
        serialized = '';
        fireEvent.click(small(name));
      }
      await ready('Download');
      await waitFor(() => expect(serialized).toContain('<svg'));
      expect(serialized).not.toContain('secret');
    }
    expect(screen.getByRole('dialog').innerHTML).not.toContain('secret');

    fireEvent.click(small('Projects'));
    expect(screen.getByRole('img', { name: 'Top project: Project 1 100%' })).toBeTruthy();
    fireEvent.click(await hideNames());
    expect(screen.getByRole('img', { name: 'Top project: secret-app 100%' })).toBeTruthy();
    await waitFor(() => expect(serialized).toContain('secret-app'));
  });

  it('is swiped on a phone, the image in the middle being the one saved', async () => {
    open({ phone: true, year: 2026 });
    await ready('Download');
    const strip = screen.getByRole('group', { name: 'Image' });
    const slides = within(strip).getAllByRole('button');
    expect(slides.map(slide => slide.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    // jsdom lays nothing out: slides of 322 with 10 between them, in a strip of 390.
    Object.defineProperty(strip, 'clientWidth', { value: 390 });
    slides.forEach((slide, i) => {
      Object.defineProperty(slide, 'offsetLeft', { value: 34 + i * 332 });
      Object.defineProperty(slide, 'offsetWidth', { value: 322 });
    });
    strip.scrollLeft = 3 * 332 - 40;
    fireEvent.scroll(strip);
    expect(slides.map(slide => slide.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true', 'false']);
    fireEvent.click(await ready('Download'));
    expect(downloads.at(-1)!.name).toMatch(/^claude-hours-/);
    // A tap on the next one brings it to the middle.
    fireEvent.click(slides[4]!);
    expect(strip.scrollLeft).toBe(4 * 332);
  });
});

describe('share dialog of the achievements', () => {
  it('holds one image, no switch, and asks the server nothing', async () => {
    open({ achievements: { answer: { tracks: [{ id: 'tokens', since: '2026-11-11', tier: 3, value: 35.6e9 }, { id: 'streak', tier: 0, value: 2 }] }, since: '2026-09-28' } });
    fireEvent.click(await ready('Download'));
    expect(screen.getByRole('img', { name: 'Achievements: Tokens 35.6bn Gold, Longest streak 2 days No tier yet' }).textContent).toContain('28 Sept – 9 Dec 2026');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Image' })).toBeNull();
    expect(downloads.at(-1)!.name).toBe('claude-achievements-2026-09-28-2026-12-09.png');
    expect(requests.filter(url => url.startsWith('/api/'))).toEqual([]);
  });
});

describe('share dialog over a period without usage', () => {
  it('says so, without an image or its buttons', async () => {
    const request: ShareRequest = { anonymous: false, choice: { from: '2026-01-01', kind: 'custom', to: '2026-01-31' }, ctx, generatedAt: new Date(NOW).toISOString(), onClearFilters: () => {} };
    render(
      <ToastProvider>
        <ShareDialog onClose={() => {}} open phone={false} request={request} />
      </ToastProvider>,
    );
    expect(await screen.findByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Copy|Download|Clear/ })).toBeNull();
  });
});
