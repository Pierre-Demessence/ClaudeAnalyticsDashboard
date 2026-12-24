import type { LucideIcon } from 'lucide-react';

import { Activity, Calendar, CalendarRange, Folder, Gauge, Layers, LayoutGrid, Lightbulb, List, Menu, MessagesSquare, SlidersVertical, Timer, Trophy, Wrench } from 'lucide-react';

import type { ViewId } from '@/dashboard/tabs';

/** Each view's icon, in the side menu and the phone's bottom bar and Browse. */
export const TAB_ICONS: Record<ViewId, LucideIcon> = {
  achievements: Trophy,
  activity: Activity,
  browse: Menu,
  calibration: SlidersVertical,
  conversations: MessagesSquare,
  insights: Lightbulb,
  overview: Gauge,
  plans: List,
  projects: Folder,
  sessions: Timer,
  summary: LayoutGrid,
  tokens: Layers,
  tools: Wrench,
  weeks: Calendar,
  year: CalendarRange,
};
