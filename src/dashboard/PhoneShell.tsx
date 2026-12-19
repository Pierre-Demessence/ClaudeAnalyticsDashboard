import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Calendar, Check, ChevronDown, CircleArrowUp, Ellipsis, Eye, Moon, Settings, User } from 'lucide-react';
import { useRef, useState } from 'react';

import type { Summary } from '@/dashboard/api';
import type { HistoryView } from '@/dashboard/history';
import type { TabId } from '@/dashboard/tabs';
import type { Theme } from '@/dashboard/theme';
import type { UpdateView } from '@/dashboard/useUpdate';

import { PLAN_LABELS } from '@/core/plans';
import { CheckIcon } from '@/dashboard/CheckUpdate';
import { formatRelative } from '@/dashboard/format';
import { OPTIONS, pickOf, pickSelection } from '@/dashboard/rangePick';
import { RangeDates, RangeStep } from '@/dashboard/RangePicker';
import { RefreshButton } from '@/dashboard/Refresh';
import { Sheet } from '@/dashboard/Sheet';
import { TAB_ICONS } from '@/dashboard/tabIcons';
import { hasRange, tabHref, TABS } from '@/dashboard/tabs';
import { UpdateCard } from '@/dashboard/UpdateNotice';
import { CHECK_LABEL, useCheckUpdate } from '@/dashboard/useCheckUpdate';
import { useNow } from '@/dashboard/useNow';
import { CollectorStatus } from '@/dashboard/UserMenu';
import { releaseUrl } from '@/dashboard/useUpdate';
import '@/dashboard/phone.css';

type SheetId = 'menu' | 'more' | 'range';

/** The tabs of the bottom bar; the others are in its More sheet. */
const BAR_TABS: readonly TabId[] = ['overview', 'tokens', 'activity', 'weeks'];
const MORE_TABS: readonly TabId[] = ['sessions', 'plans', 'calibration', 'projects', 'conversations', 'tools', 'insights'];

const labelOf = (id: TabId) => TABS.find(tab => tab.id === id)!.label;

interface Props {
  anonymous: boolean;
  busy: boolean;
  children: ReactNode;
  summary?: Summary;
  tab: TabId;
  theme: Theme;
  /** The card of a newer version, and the sheet's update item and version line. */
  update?: UpdateView;
  /** The open history tab's range; absent on a tab without one. */
  view?: HistoryView;
  onChooseTheme: (theme: Theme) => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onToggleAnonymous: () => void;
}

interface ItemProps {
  children: ReactNode;
  disabled?: boolean;
  icon?: LucideIcon;
  /** The row of the current choice. */
  on?: boolean;
  /** Names the update: the row shows in the link color. */
  link?: boolean;
  /** Makes the row a switch in this state. */
  switched?: boolean;
  /** What the row holds now, at its right end. */
  value?: string;
  onClick: () => void;
}

/** A row of a sheet: an icon, its label and, at the right, its current value. */
function SheetItem({ children, disabled, icon: Icon, link, on, onClick, switched, value }: ItemProps) {
  return (
    <button
      aria-checked={switched}
      aria-current={on ? 'true' : undefined}
      className="sheet-item"
      data-link={link ? '' : undefined}
      data-on={on ? '' : undefined}
      disabled={disabled}
      onClick={onClick}
      role={switched === undefined ? undefined : 'switch'}
      type="button"
    >
      {Icon ? <Icon aria-hidden="true" size={20} /> : <span aria-hidden="true" className="sheet-item-gap" />}
      {children}
      {value && <span className="sheet-item-value">{value}</span>}
    </button>
  );
}

/** The refresh icon beside the version in the My dashboard sheet: asks npm now. */
function SheetCheck({ update }: { update: UpdateView }) {
  const { check, checking } = useCheckUpdate(update);
  return (
    <button aria-busy={checking} aria-label={CHECK_LABEL} className="sheet-check" onClick={() => void check()} type="button">
      <CheckIcon checking={checking} />
    </button>
  );
}

/** The plan and when the last reading was taken, above the title. */
function Meta({ summary }: { summary: Summary }) {
  const now = useNow();
  const readAt = summary.current?.readAt;
  return (
    <span className="phone-meta">
      {`${PLAN_LABELS[summary.plan]} · ${readAt ? `last reading ${formatRelative(readAt, now)}` : 'no reading yet'}`}
    </span>
  );
}

/** The range of a history tab: its button (opening the range sheet), the dates with their arrows, and the date fields of a custom range. */
function PhoneRange({ onOpen, view }: { onOpen: () => void; view: HistoryView }) {
  if (!view.choice || !view.range)
    return null;
  const current = OPTIONS.find(([value]) => value === pickOf(view.choice!))![1];
  return (
    <div className="phone-range">
      <button aria-haspopup="dialog" className="phone-range-button" onClick={onOpen} type="button">
        <Calendar aria-hidden="true" size={16} />
        {current}
        <ChevronDown aria-hidden="true" size={16} />
      </button>
      <RangeStep view={view} />
      <RangeDates view={view} />
    </div>
  );
}

/** The layout under 768 px: a large title with Refresh and My dashboard, a bottom bar, and sheets for More, My dashboard and the range. */
export function PhoneShell({ anonymous, busy, children, onChooseTheme, onOpenSettings, onRefresh, onToggleAnonymous, summary, tab, theme, update, view }: Props) {
  const [sheet, setSheet] = useState<SheetId>();
  const barRef = useRef<HTMLElement>(null);
  const close = () => setSheet(undefined);
  const inMore = MORE_TABS.includes(tab);
  const picked = view?.picked;

  return (
    <div className="phone-shell">
      <header className="phone-header">
        <div className="phone-title">
          {summary && <Meta summary={summary} />}
          <h1>{labelOf(tab)}</h1>
        </div>
        {summary && <RefreshButton busy={busy} endpointEnabled={summary.endpointEnabled} iconOnly onRefresh={onRefresh} />}
        <button aria-expanded={sheet === 'menu'} aria-haspopup="dialog" aria-label="My dashboard" className="phone-round" onClick={() => setSheet('menu')} type="button">
          <User aria-hidden="true" size={18} />
        </button>
      </header>
      <main className="phone-main">
        {update?.latest && update.noticeShown && <UpdateCard latest={update.latest} onClose={update.onCloseNotice} onUpdate={update.onOpenDialog} />}
        {view && hasRange(tab) && <PhoneRange onOpen={() => setSheet('range')} view={view} />}
        {children}
      </main>
      <nav aria-label="Sections" className="phone-bar" ref={barRef}>
        {BAR_TABS.map((id) => {
          const Icon = TAB_ICONS[id];
          return (
            <a
              aria-current={id === tab ? 'page' : undefined}
              className="phone-tab"
              data-on={id === tab && sheet !== 'more' ? '' : undefined}
              href={tabHref(id, picked)}
              key={id}
              onClick={close}
            >
              <span className="phone-pill"><Icon aria-hidden="true" size={20} /></span>
              {labelOf(id)}
            </a>
          );
        })}
        <button
          aria-current={inMore ? 'page' : undefined}
          aria-expanded={sheet === 'more'}
          aria-haspopup="dialog"
          className="phone-tab"
          data-on={inMore || sheet === 'more' ? '' : undefined}
          onClick={() => setSheet(sheet === 'more' ? undefined : 'more')}
          type="button"
        >
          <span className="phone-pill"><Ellipsis aria-hidden="true" size={20} /></span>
          More
        </button>
      </nav>

      <Sheet label="More" onClose={close} open={sheet === 'more'} stayOpenIn={barRef}>
        <nav aria-label="More sections">
          {MORE_TABS.map((id) => {
            const Icon = TAB_ICONS[id];
            return (
              <a
                aria-current={id === tab ? 'page' : undefined}
                className="sheet-item"
                data-on={id === tab ? '' : undefined}
                href={tabHref(id, picked)}
                key={id}
                onClick={close}
              >
                <Icon aria-hidden="true" size={20} />
                {labelOf(id)}
              </a>
            );
          })}
        </nav>
      </Sheet>

      <Sheet label="My dashboard" onClose={close} open={sheet === 'menu'} stayOpenIn={barRef}>
        {summary && (
          <div className="sheet-head">
            <span aria-hidden="true" className="user-avatar"><User size={16} /></span>
            <span className="sheet-head-text">
              <strong>{`${PLAN_LABELS[summary.plan]} plan`}</strong>
              <CollectorStatus summary={summary} />
            </span>
          </div>
        )}
        {update?.latest && (
          <SheetItem
            icon={CircleArrowUp}
            link
            onClick={() => {
              close();
              update.onOpenDialog();
            }}
          >
            {`Update to ${update.latest}`}
          </SheetItem>
        )}
        <SheetItem
          icon={Eye}
          onClick={() => {
            onToggleAnonymous();
            close();
          }}
          switched={anonymous}
          value={anonymous ? 'On' : 'Off'}
        >
          Hide names
        </SheetItem>
        <SheetItem
          icon={Moon}
          onClick={() => {
            onChooseTheme(theme === 'dark' ? 'light' : 'dark');
            close();
          }}
          value={theme === 'dark' ? 'Dark' : 'Light'}
        >
          Theme
        </SheetItem>
        <SheetItem
          disabled={!summary}
          icon={Settings}
          onClick={() => {
            close();
            onOpenSettings();
          }}
        >
          Settings
        </SheetItem>
        {update?.version && (
          <div className="sheet-version-row">
            <a className="sheet-version" href={releaseUrl(update.version)} rel="noreferrer" target="_blank">{`Version ${update.version}`}</a>
            {update.canCheck && <SheetCheck update={update} />}
          </div>
        )}
      </Sheet>

      <Sheet label="Range" onClose={close} open={sheet === 'range'} stayOpenIn={barRef} title="Range">
        {view && OPTIONS.map(([value, label]) => (
          <SheetItem
            icon={view.choice && pickOf(view.choice) === value ? Check : undefined}
            key={value}
            on={view.choice && pickOf(view.choice) === value}
            onClick={() => {
              pickSelection(view, value);
              close();
            }}
          >
            {label}
          </SheetItem>
        ))}
      </Sheet>
    </div>
  );
}
