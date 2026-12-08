import { Dialog } from '@base-ui/react/dialog';
import { Copy, X } from 'lucide-react';

import type { Install } from '@/core/types';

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

/** What the user runs, by install: one box per pair, which the copy button copies whole. */
const STEPS: Partial<Record<Install, { intro: string; lines: readonly string[] }>> = {
  docker: { intro: 'In the folder of your compose.yaml, run:', lines: ['docker compose pull', 'docker compose up -d'] },
  npm: { intro: 'Run these in a terminal:', lines: ['npm install -g claude-analytics-dashboard@latest', 'claude-analytics-dashboard start --background --no-open'] },
};

/** The steps to update to `latest`, in the Settings dialog's frame. Opened by the bar, the card and the menu item. */
export function UpdateDialog({ install, latest, onClose, open, version }: Props) {
  const toast = useToast();
  const steps = STEPS[install];
  // The clipboard is missing on a page that is not a secure context, and a refused write rejects.
  const copy = async () => {
    if (!steps)
      return;
    try {
      await navigator.clipboard.writeText(steps.lines.join('\n'));
      toast('Copied');
    }
    catch {
      toast('Couldn\'t copy: select the commands instead');
    }
  };

  return (
    <Dialog.Root onOpenChange={next => !next && onClose()} open={open}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog-popup update-dialog">
          <div className="dialog-head">
            <Dialog.Title render={<h2 />}>{`Update to ${latest}`}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="icon-button dialog-close" render={<button type="button" />}>
              <X aria-hidden="true" size={18} />
            </Dialog.Close>
          </div>
          <div className="dialog-body">
            <p>
              {`You have ${version}. `}
              <a href={releaseUrl(latest)} rel="noreferrer" target="_blank">{`What's new in ${latest}`}</a>
            </p>
            {steps && (
              <>
                <p>{steps.intro}</p>
                <div className="update-steps">
                  <pre><code>{steps.lines.join('\n')}</code></pre>
                  <button aria-label="Copy the commands" className="icon-button update-copy" onClick={copy} type="button">
                    <Copy aria-hidden="true" size={16} />
                  </button>
                </div>
              </>
            )}
          </div>
          <div className="dialog-foot">
            <Dialog.Close render={<button type="button" />}>Close</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
