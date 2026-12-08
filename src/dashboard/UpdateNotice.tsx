import { CircleArrowUp, X } from 'lucide-react';

import { releaseUrl } from '@/dashboard/useUpdate';
import '@/dashboard/update.css';

interface Props {
  latest: string;
  onClose: () => void;
  onUpdate: () => void;
}

/** The desktop's notice of a newer version, above the page: what is out, its notes, Update and close. */
export function UpdateBar({ latest, onClose, onUpdate }: Props) {
  return (
    <section aria-label="Update available" className="update-bar">
      <CircleArrowUp aria-hidden="true" className="update-icon" size={18} />
      <strong>{`Version ${latest} is out`}</strong>
      <a href={releaseUrl(latest)} rel="noreferrer" target="_blank">What&apos;s new</a>
      <span className="update-grow" />
      <button className="primary" onClick={onUpdate} type="button">Update</button>
      <button aria-label="Close" className="icon-button update-close" onClick={onClose} type="button">
        <X aria-hidden="true" size={18} />
      </button>
    </section>
  );
}

/** The phone's notice, a card under the title; Not now closes it for this version. */
export function UpdateCard({ latest, onClose, onUpdate }: Props) {
  return (
    <section aria-label="Update available" className="update-card">
      <div className="update-card-head">
        <CircleArrowUp aria-hidden="true" className="update-icon" size={18} />
        <strong>{`Version ${latest} is out`}</strong>
        <a href={releaseUrl(latest)} rel="noreferrer" target="_blank">What&apos;s new</a>
      </div>
      <div className="update-card-actions">
        <button onClick={onClose} type="button">Not now</button>
        <button className="primary" onClick={onUpdate} type="button">Update</button>
      </div>
    </section>
  );
}
