/** The images the Share dialog offers: one of a period, a set of a year, one of the achievements. */
import type { Achievements } from '@/core/achievements';
import type { AchievementsImageData } from '@/dashboard/achievementsData';
import type { ShareImageData } from '@/dashboard/shareImageData';
import type { YearImagesData } from '@/dashboard/yearData';

import { achievementsImageData } from '@/dashboard/achievementsData';

type ImageData
  = | { id: 'achievements'; data: AchievementsImageData }
    | { id: 'hours'; data: YearImagesData['hours'] }
    | { id: 'kind'; data: YearImagesData['kind'] }
    | { id: 'numbers'; data: YearImagesData['numbers'] }
    | { id: 'projects'; data: YearImagesData['projects'] }
    | { id: 'usage'; data: ShareImageData };

/** An image, with its name in a set and the name of the file it is saved as. */
export type SharedImage = ImageData & { name: string; file: string };

export const periodImages = (data: ShareImageData): SharedImage[] => [{ id: 'usage', name: 'Usage', data, file: `claude-usage-${data.from}-${data.to}.png` }];

export function yearImages({ hours, kind, numbers, projects, usage }: YearImagesData): SharedImage[] {
  const file = (what: string) => `claude-${what}-${usage.from}-${usage.to}.png`;
  return [
    { id: 'usage', name: 'Year', data: usage, file: file('usage') },
    { id: 'kind', name: 'Kind of user', data: kind, file: file('kind') },
    { id: 'projects', name: 'Projects', data: projects, file: file('projects') },
    { id: 'hours', name: 'Hours', data: hours, file: file('hours') },
    { id: 'numbers', name: 'Numbers', data: numbers, file: file('numbers') },
  ];
}

/** `since` is the first stored day. */
export function achievementsImages(answer: Achievements, since: string, ctx: { now: number; timeZone: string }): SharedImage[] {
  const data = achievementsImageData(answer, since, ctx);
  return [{ id: 'achievements', name: data.title, data, file: `claude-achievements-${data.from}-${data.to}.png` }];
}

const listed = (parts: readonly (readonly string[])[]) => parts.map(part => part.filter(Boolean).join(' ')).join(', ');

/** What an image says, for those who cannot see it. */
export function sharedImageLabel({ id, data }: SharedImage): string {
  switch (id) {
    case 'usage': return `${data.title}: ${listed(data.figures.map(({ label, value }) => [value, ...label]))}`;
    case 'projects': return `${data.title}: ${listed(data.projects.map(({ name, share }) => [name, share]))}`;
    case 'hours': return `${data.title}: tokens of each hour of the day`;
    case 'kind': return `${data.title}: ${listed(data.kinds.map(({ name, proof }) => [name, proof?.figure ?? '', proof?.words ?? '']))}`;
    case 'numbers': return `${data.title}: ${listed(data.numbers.map(({ label, value }) => [value, label]))}`;
    case 'achievements': return `${data.title}: ${listed(data.tracks.map(({ name, medal, value }) => [name, value, medal]))}`;
  }
}
