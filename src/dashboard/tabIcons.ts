import type { LucideIcon } from 'lucide-react';

import { Activity, Calendar, Folder, Gauge, Layers, Lightbulb, List, MessagesSquare, SlidersVertical, Timer, Wrench } from 'lucide-react';

import type { TabId } from '@/dashboard/tabs';

/** Each tab's icon, in the side menu and the phone's bottom bar and More sheet. */
export const TAB_ICONS: Record<TabId, LucideIcon> = {
  activity: Activity,
  calibration: SlidersVertical,
  conversations: MessagesSquare,
  insights: Lightbulb,
  overview: Gauge,
  plans: List,
  projects: Folder,
  sessions: Timer,
  tokens: Layers,
  tools: Wrench,
  weeks: Calendar,
};
