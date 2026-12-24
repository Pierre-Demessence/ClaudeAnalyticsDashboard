import { Share2 } from 'lucide-react';

/** Opens the Share dialog from a page that has images of its own. */
export function ShareButton({ onClick }: { onClick: () => void }) {
  return (
    <button aria-haspopup="dialog" className="share-button" onClick={onClick} type="button">
      <Share2 aria-hidden="true" size={15} />
      Share
    </button>
  );
}
