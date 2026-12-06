import { Menu } from '@base-ui/react/menu';
import { ChevronsUpDown, Eye, Moon, Settings, User } from 'lucide-react';

import type { Summary } from '@/dashboard/api';
import type { Theme } from '@/dashboard/theme';

import { PLAN_LABELS } from '@/core/plans';
import { formatRelative } from '@/dashboard/format';
import { InfoTip } from '@/dashboard/Tip';
import { useNow } from '@/dashboard/useNow';

interface Props {
  anonymous: boolean;
  summary?: Summary;
  theme: Theme;
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onToggleAnonymous: () => void;
}

/** Whether the collector last ran well: a green dot and when it ran, or a red dot with the error behind an info tip. Shared with the phone's My dashboard sheet. */
export function CollectorStatus({ summary }: { summary: Summary }) {
  const now = useNow();
  const { lastError, lastRunAt } = summary.status;
  return lastError
    ? (
        <span className="user-menu-status">
          <span aria-hidden="true" className="status-dot bad" />
          Last run failed
          <InfoTip label="About the failed run">{lastError}</InfoTip>
        </span>
      )
    : (
        <span className="user-menu-status">
          <span aria-hidden="true" className="status-dot ok" />
          {`Collector OK${lastRunAt ? ` · ran ${formatRelative(lastRunAt, now)}` : ''}`}
        </span>
      );
}

/** The plan and the collector's state, at the head of the user menu. */
function MenuHead({ summary }: { summary: Summary }) {
  return (
    <div className="user-menu-head">
      <strong>{`${PLAN_LABELS[summary.plan]} plan`}</strong>
      <CollectorStatus summary={summary} />
    </div>
  );
}

/** "My dashboard" at the foot of the side menu: the plan, the collector's state, Settings, Hide names and the theme. */
export function UserMenu({ anonymous, onChooseTheme, onOpenSettings, onToggleAnonymous, summary, theme }: Props) {
  return (
    <Menu.Root>
      <Menu.Trigger className="user-button">
        <span aria-hidden="true" className="user-avatar"><User size={16} /></span>
        <span className="user-text">
          <span className="user-name">My dashboard</span>
          {summary && <span className="user-plan">{`${PLAN_LABELS[summary.plan]} plan`}</span>}
        </span>
        <ChevronsUpDown aria-hidden="true" className="user-chevron" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="start" className="menu-positioner" side="top" sideOffset={8}>
          <Menu.Popup className="menu-popup">
            {summary && <MenuHead summary={summary} />}
            <Menu.Item className="menu-item" disabled={!summary} onClick={onOpenSettings}>
              <Settings aria-hidden="true" size={16} />
              Settings
            </Menu.Item>
            <Menu.CheckboxItem checked={anonymous} className="menu-item" closeOnClick={false} onCheckedChange={onToggleAnonymous}>
              <Eye aria-hidden="true" size={16} />
              <span className="menu-grow">Hide names</span>
              <span aria-hidden="true" className="menu-switch" />
            </Menu.CheckboxItem>
            <div className="menu-row">
              <Moon aria-hidden="true" size={16} />
              <span className="menu-grow" id="theme-label">Theme</span>
              <Menu.RadioGroup aria-labelledby="theme-label" className="menu-seg" onValueChange={value => onChooseTheme(value as Theme)} value={theme}>
                <Menu.RadioItem className="menu-seg-item" closeOnClick={false} value="light">Light</Menu.RadioItem>
                <Menu.RadioItem className="menu-seg-item" closeOnClick={false} value="dark">Dark</Menu.RadioItem>
              </Menu.RadioGroup>
            </div>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
