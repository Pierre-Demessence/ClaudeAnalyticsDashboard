import type { LucideIcon } from 'lucide-react';

import { Activity, Calendar, CircleDollarSign, Gauge, Layers, List, SlidersVertical } from 'lucide-react';

import type { TabId } from '@/dashboard/tabs';

/** Each tab's icon, in the side menu and the phone's bottom bar and More sheet. */
export const TAB_ICONS: Record<TabId, LucideIcon> = {
  activity: Activity,
  calibration: SlidersVertical,
  costs: CircleDollarSign,
  overview: Gauge,
  plans: List,
  tokens: Layers,
  weeks: Calendar,
};
