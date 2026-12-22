import type { Summary } from '@/dashboard/api';
import type { PickedFilters, PickedRanges, TabId } from '@/dashboard/tabs';
import type { Theme } from '@/dashboard/theme';
import type { UpdateView } from '@/dashboard/useUpdate';

import { TAB_ICONS } from '@/dashboard/tabIcons';
import { TAB_GROUPS, tabHref, TABS } from '@/dashboard/tabs';
import { UserMenu } from '@/dashboard/UserMenu';

import brand from '../../brand.json';

interface Props {
  anonymous: boolean;
  /** The filters and unit picked, carried by the links of the filter tabs. */
  filters?: PickedFilters;
  /** The ranges picked, each carried by the links of its group's tabs. */
  picked?: PickedRanges;
  summary?: Summary;
  tab: TabId;
  /** A page within the tab is open: its entry stays highlighted, no longer as the page shown. */
  onPage?: boolean;
  theme: Theme;
  update?: UpdateView;
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onToggleAnonymous: () => void;
}

/** The brand, the tabs and the user menu: a sticky column on a wide window, a row of tabs on a narrow one. */
export function SideMenu({ anonymous, filters, onChooseTheme, onOpenSettings, onPage, onToggleAnonymous, picked, summary, tab, theme, update }: Props) {
  const current = onPage ? 'true' : 'page';
  return (
    <aside className="side-menu">
      <p className="brand">{brand.name}</p>
      <nav aria-label="Sections" className="side-nav">
        {TAB_GROUPS.map(group => (
          <div aria-labelledby={`side-group-${group.id}`} className="side-group" key={group.id} role="group">
            <h2 className="side-group-title" id={`side-group-${group.id}`}>{group.label}</h2>
            {TABS.filter(t => t.group === group.id).map(({ id, label }) => {
              const Icon = TAB_ICONS[id];
              return (
                <a aria-current={id === tab ? current : undefined} href={tabHref(id, picked, filters)} key={id}>
                  <Icon aria-hidden="true" size={18} />
                  {label}
                </a>
              );
            })}
          </div>
        ))}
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
