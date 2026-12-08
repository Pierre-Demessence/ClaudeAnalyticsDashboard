import { Dialog } from '@base-ui/react/dialog';
import { CircleX, Copy, LoaderCircle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { Install } from '@/core/types';

import { loadHealth, reloadPage, startUpdate } from '@/dashboard/api';
import { useToast } from '@/dashboard/useToast';
import { releaseUrl } from '@/dashboard/useUpdate';
import '@/dashboard/update.css';

interface Props {
  /** How the server was installed; only npm and Docker have steps. */
  install: Install;
  latest: string;
  open: boolean;
  /** The running version. */
  version: string;
  onClose: () => void;
}

const INSTALL_NPM = 'npm install -g claude-analytics-dashboard@latest';
const START_NPM = 'claude-analytics-dashboard start --background --no-open';

/** What the user runs, by install: one box per pair, which the copy button copies whole. */
const STEPS: Partial<Record<Install, { intro: string; lines: readonly string[] }>> = {
  docker: { intro: 'In the folder of your compose.yaml, run:', lines: ['docker compose pull', 'docker compose up -d'] },
  npm: { intro: 'Run these in a terminal:', lines: [INSTALL_NPM, START_NPM] },
};

const POLL_EVERY_MS = 1_000;
/** The install takes npm a minute or two at most; the restart itself a few seconds. */
const NEW_VERSION_WAIT_MS = 120_000;

/** Where an update started from the dialog is: `installed` is npm done but the new version not answering. */
type Run = { installed: string; kind: 'installed' } | { kind: 'failed'; reason: string } | { kind: 'idle' | 'updating' };

/** Resolves true once the server answers as `latest`, false after two minutes or once `cancelled`. */
async function waitForVersion(latest: string, cancelled: () => boolean): Promise<boolean> {
  const deadline = Date.now() + NEW_VERSION_WAIT_MS;
  while (Date.now() < deadline && !cancelled()) {
    await new Promise(resolve => setTimeout(resolve, POLL_EVERY_MS));
    // The old server answers until it stops and nothing answers while the new one starts.
    if (await loadHealth().then(({ version }) => version === latest, () => false))
      return true;
  }
  return false;
}

/** A failed request to the server reads as the server not answering; its own refusals carry their reason. */
function reasonOf(error: unknown): string {
  // A cut reply (the server restarting) fails in the fetch or while reading its body.
  return error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError) ? error.message : 'the dashboard did not answer';
}

interface CommandsProps {
  lines: readonly string[];
  onCopy: () => void;
}

/** The commands in one box, with a copy button that stays put while long lines scroll. */
function Commands({ lines, onCopy }: CommandsProps) {
  return (
    <div className="update-steps">
      <pre><code>{lines.join('\n')}</code></pre>
      <button aria-label="Copy the commands" className="icon-button update-copy" onClick={onCopy} type="button">
        <Copy aria-hidden="true" size={16} />
      </button>
    </div>
  );
}

/**
 * The steps to update to `latest`, in the Settings dialog's frame. Opened by the bar, the card and
 * the menu item. A global npm install updates itself from here; Docker and the rest show commands.
 */
export function UpdateDialog({ install, latest, onClose, open, version }: Props) {
  const toast = useToast();
  const [run, setRun] = useState<Run>({ kind: 'idle' });
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const steps = STEPS[install];
  const updating = run.kind === 'updating';
  // The clipboard is missing on a page that is not a secure context, and a refused write rejects.
  const copy = async (lines: readonly string[]) => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast('Copied');
    }
    catch {
      toast('Couldn\'t copy: select the commands instead');
    }
  };
  // Closing is refused while npm runs: the page reloads or shows what went wrong within minutes.
  const close = () => {
    if (updating)
      return;
    setRun({ kind: 'idle' });
    onClose();
  };
  const update = async () => {
    setRun({ kind: 'updating' });
    let installed: string;
    try {
      ({ version: installed } = await startUpdate());
    }
    catch (error) {
      setRun({ kind: 'failed', reason: reasonOf(error) });
      return;
    }
    // The server installs the newest version its check found, which may be newer than the one named here.
    if (await waitForVersion(installed, () => !mountedRef.current))
      reloadPage();
    else if (mountedRef.current)
      setRun({ installed, kind: 'installed' });
  };

  let body;
  if (run.kind === 'updating') {
    body = (
      <>
        <p className="update-working">
          <LoaderCircle aria-hidden="true" className="spin" size={16} />
          <strong>{`Updating to ${latest}…`}</strong>
        </p>
        <p className="update-note">This page reloads when it&apos;s done.</p>
      </>
    );
  }
  else if (run.kind === 'installed') {
    body = (
      <>
        <p>{`${run.installed} is installed, but it did not start. Start it in a terminal:`}</p>
        <Commands lines={[START_NPM]} onCopy={() => copy([START_NPM])} />
      </>
    );
  }
  else if (run.kind === 'failed' && steps) {
    body = (
      <>
        <p className="callout critical" role="alert">
          <CircleX aria-hidden="true" className="icon-inline icon-critical" size={16} />
          <span>{`The update failed: ${run.reason.replace(/\.$/, '')}.`}</span>
        </p>
        <p>Run these in a terminal instead:</p>
        <Commands lines={steps.lines} onCopy={() => copy(steps.lines)} />
      </>
    );
  }
  else {
    body = (
      <>
        <p>
          {`You have ${version}. `}
          <a href={releaseUrl(latest)} rel="noreferrer" target="_blank">{`What's new in ${latest}`}</a>
        </p>
        {install === 'npm'
          ? <p>The dashboard installs it with npm and restarts. This page reloads when it&apos;s done.</p>
          : steps && (
            <>
              <p>{steps.intro}</p>
              <Commands lines={steps.lines} onCopy={() => copy(steps.lines)} />
            </>
          )}
      </>
    );
  }

  return (
    <Dialog.Root onOpenChange={next => !next && close()} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog-popup update-dialog">
          <div className="dialog-head">
            <Dialog.Title render={<h2 />}>{`Update to ${latest}`}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="icon-button dialog-close" disabled={updating} render={<button type="button" />}>
              <X aria-hidden="true" size={18} />
            </Dialog.Close>
          </div>
          <div className="dialog-body">{body}</div>
          <div className="dialog-foot">
            {install === 'npm' && run.kind === 'idle'
              ? (
                  <>
                    <Dialog.Close render={<button type="button" />}>Cancel</Dialog.Close>
                    <button className="primary" onClick={update} type="button">Update now</button>
                  </>
                )
              : <Dialog.Close disabled={updating} render={<button type="button" />}>Close</Dialog.Close>}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
