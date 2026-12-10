import { useCallback, useEffect, useState } from 'react';

import type { VersionAnswer } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { checksForUpdates } from '@/core/versions';
import { checkForUpdate, loadVersion } from '@/dashboard/api';

/** The version whose bar or card the user closed; a newer version shows it again. */
const HIDDEN_KEY = 'cca-update-hidden';

const RELEASES_URL = 'https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/releases/tag';

/** Where the release notes of `version` are. */
export const releaseUrl = (version: string) => `${RELEASES_URL}/v${version}`;

// Storage can throw (private mode, blocked site data): a closed notice then stays closed for the page only.
function readHidden(): string | undefined {
  try {
    return localStorage.getItem(HIDDEN_KEY) ?? undefined;
  }
  catch {
    return undefined;
  }
}

function storeHidden(version: string): void {
  try {
    localStorage.setItem(HIDDEN_KEY, version);
  }
  catch {}
}

/** What the user menu, the phone's sheet and the bar or card show of an update. */
export interface UpdateView {
  /** Whether the user can ask for a check now: the install checks and the setting is on. */
  canCheck?: boolean;
  /** The newer version npm reports; absent when the check is off or nothing is newer. */
  latest?: string;
  /** Whether the bar (or the phone's card) shows: a newer version the user has not closed it for. */
  noticeShown: boolean;
  /** The running version, on every install; absent until the server answered. */
  version?: string;
  /** Asks npm now and takes the answer in; rejects with why it could not. */
  onCheck?: () => Promise<VersionAnswer>;
  /** Hides the bar and the card until the next version; the menu item stays. */
  onCloseNotice: () => void;
  onOpenDialog: () => void;
}

export interface UpdateState {
  dialogOpen: boolean;
  /** How this server was installed, which says what the dialog's steps are. */
  install?: VersionAnswer['install'];
  view: UpdateView;
  closeDialog: () => void;
}

/**
 * The server's version answer, read on load and with each summary reload. A save that turns the
 * check off drops the offer at once, through the summary's `updateCheck`, before the next answer.
 */
export function useUpdate(summary: Summary | undefined): UpdateState {
  const [answer, setAnswer] = useState<VersionAnswer>();
  const [hidden, setHidden] = useState(readHidden);
  const [dialogOpen, setDialogOpen] = useState(false);
  const generatedAt = summary?.generatedAt;

  useEffect(() => {
    let cancelled = false;
    loadVersion().then(
      (next) => {
        if (!cancelled)
          setAnswer(next);
      },
      // A failed read (the server restarting) keeps the last answer, so the notice and an open dialog stay.
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [generatedAt]);

  const latest = summary?.updateCheck ? answer?.latest : undefined;
  const closeNotice = useCallback(() => {
    if (latest) {
      storeHidden(latest);
      setHidden(latest);
    }
  }, [latest]);
  const checkNow = useCallback(async () => {
    const next = await checkForUpdate();
    setAnswer(next);
    return next;
  }, []);
  const canCheck = summary?.updateCheck === true && answer !== undefined && checksForUpdates(answer.install);
  const closeDialog = useCallback(() => setDialogOpen(false), []);
  const openDialog = useCallback(() => setDialogOpen(true), []);

  return {
    closeDialog,
    dialogOpen,
    install: answer?.install,
    view: { canCheck, latest, noticeShown: latest !== undefined && hidden !== latest, onCheck: checkNow, onCloseNotice: closeNotice, onOpenDialog: openDialog, version: answer?.version },
  };
}
