import type { LucideIcon } from 'lucide-react';

import { Activity, Calendar, CircleDollarSign, Gauge, Layers, List, SlidersVertical } from 'lucide-react';

import type { RangeChoice } from '@/core/range';
import type { Summary } from '@/dashboard/api';
import type { TabId } from '@/dashboard/tabs';
import type { Theme } from '@/dashboard/theme';

import { tabHref, TABS } from '@/dashboard/tabs';
import { UserMenu } from '@/dashboard/UserMenu';

import brand from '../../brand.json';

const ICONS: Record<TabId, LucideIcon> = {
  activity: Activity,
  calibration: SlidersVertical,
  costs: CircleDollarSign,
  overview: Gauge,
  plans: List,
  tokens: Layers,
  weeks: Calendar,
};

interface Props {
  anonymous: boolean;
  /** The history range, carried by the links of the tabs that read it. */
  range?: RangeChoice;
  summary?: Summary;
  tab: TabId;
  theme: Theme;
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onToggleAnonymous: () => void;
}

/** The brand, the tabs and the user menu: a sticky column on a wide window, a row of tabs on a narrow one. */
export function SideMenu({ anonymous, onChooseTheme, onOpenSettings, onToggleAnonymous, range, summary, tab, theme }: Props) {
  return (
    <aside className="side-menu">
      <p className="brand">{brand.name}</p>
      <nav aria-label="Sections" className="side-nav">
        {TABS.map(({ id, label }) => {
          const Icon = ICONS[id];
          return (
            <a aria-current={id === tab ? 'page' : undefined} href={tabHref(id, range)} key={id}>
              <Icon aria-hidden="true" size={18} />
              {label}
            </a>
          );
        })}
      </nav>
      <UserMenu
        anonymous={anonymous}
        onChooseTheme={onChooseTheme}
        onOpenSettings={onOpenSettings}
        onToggleAnonymous={onToggleAnonymous}
        summary={summary}
        theme={theme}
      />
    </aside>
  );
}
