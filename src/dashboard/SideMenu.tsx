import type { RangeChoice } from '@/core/range';
import type { Summary } from '@/dashboard/api';
import type { TabId } from '@/dashboard/tabs';
import type { Theme } from '@/dashboard/theme';
import type { UpdateView } from '@/dashboard/useUpdate';

import { TAB_ICONS } from '@/dashboard/tabIcons';
import { tabHref, TABS } from '@/dashboard/tabs';
import { UserMenu } from '@/dashboard/UserMenu';

import brand from '../../brand.json';

interface Props {
  anonymous: boolean;
  /** The history range, carried by the links of the tabs that read it. */
  range?: RangeChoice;
  summary?: Summary;
  tab: TabId;
  theme: Theme;
  update?: UpdateView;
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onToggleAnonymous: () => void;
}

/** The brand, the tabs and the user menu: a sticky column on a wide window, a row of tabs on a narrow one. */
export function SideMenu({ anonymous, onChooseTheme, onOpenSettings, onToggleAnonymous, range, summary, tab, theme, update }: Props) {
  return (
    <aside className="side-menu">
      <p className="brand">{brand.name}</p>
      <nav aria-label="Sections" className="side-nav">
        {TABS.map(({ id, label }) => {
          const Icon = TAB_ICONS[id];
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
        update={update}
      />
    </aside>
  );
}
