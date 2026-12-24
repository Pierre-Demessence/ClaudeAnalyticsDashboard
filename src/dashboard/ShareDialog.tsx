import { Dialog } from '@base-ui/react/dialog';
import { Check, Copy, Download, Eye, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { RangeChoice, RangeContext } from '@/core/range';
import type { SeenName } from '@/dashboard/filtersData';
import type { PickedFilters } from '@/dashboard/tabs';

import { includesNow, resolveRange } from '@/core/range';
import { yearRange } from '@/core/year';
import { useRangeData } from '@/dashboard/history';
import { ShareImage } from '@/dashboard/ShareImage';
import { shareImageData } from '@/dashboard/shareImageData';
import { imageColors, loadImageFont, measureText, svgToPng } from '@/dashboard/sharePng';
import { Sheet } from '@/dashboard/Sheet';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { useToast } from '@/dashboard/useToast';
import { yearImageData } from '@/dashboard/yearData';
import '@/dashboard/share.css';

/** What the image is made of: the usage range, the filters and the unit picked. */
export interface ShareRequest {
  /** Whether the dashboard hides names: what the image's own switch starts as. */
  anonymous: boolean;
  choice: RangeChoice;
  ctx: RangeContext;
  filters?: PickedFilters;
  /** Changes when new calls may have changed a range that includes now. */
  generatedAt: string;
  /** The names of the picked values the range may lack. */
  seen?: ReadonlyMap<string, SeenName>;
  /** The image is of this whole year, in tokens, whatever the range and the filters. */
  year?: number;
  onClearFilters: () => void;
}

interface Props {
  open: boolean;
  phone: boolean;
  /** Absent until the first summary has arrived. */
  request?: ShareRequest;
  onClose: () => void;
}

const NOT_MADE = 'The image could not be made.';
const COPY_REFUSED = 'Your browser refused the copy. Download the image instead.';

/** The font the image carries, loaded once the dialog opens. */
function useImageFont(): { css?: string; failed: boolean } {
  const [font, setFont] = useState<{ css?: string; failed: boolean }>({ failed: false });
  useEffect(() => {
    let cancelled = false;
    loadImageFont().then(
      css => !cancelled && setFont({ css, failed: false }),
      () => !cancelled && setFont({ failed: true }),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return font;
}

/** Saves the PNG under the period's dates. */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // After the click has read it.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** The image of the period, its Hide names switch, and Copy and Download. */
function ShareBody({ anonymous, choice, ctx, filters, generatedAt, onClearFilters, seen, year }: ShareRequest) {
  // The dialog's own: it changes the image, never the dashboard's setting.
  const [hidden, setHidden] = useState(anonymous);
  const range = useMemo(() => (year === undefined ? resolveRange(choice, ctx) : yearRange(year, ctx)), [choice, ctx, year]);
  // The unit asks nothing of the server.
  const { unit: _unit, ...filter } = filters ?? {};
  const asked = year === undefined ? { filter, view: 'share' as const } : { view: 'year' as const };
  const { error, history, loading } = useRangeData(range, hidden, includesNow(range, ctx.now) ? generatedAt : undefined, asked);
  const font = useImageFont();
  const image = useMemo(() => {
    if (!history || loading)
      return undefined;
    return year === undefined ? shareImageData({ choice, ctx, filters, hidden, history, seen }) : yearImageData(history, ctx, hidden);
  }, [choice, ctx, filters, hidden, history, loading, seen, year]);
  const color = useMemo(() => (typeof image === 'object' ? imageColors() : undefined), [image]);

  const svgRef = useRef<SVGSVGElement>(null);
  // Made as soon as the image shows, so that Copy writes it within the click, as browsers require.
  const [png, setPng] = useState<{ blob?: Blob; of: typeof image }>();
  const [copied, setCopied] = useState<Blob>();
  const toast = useToast();
  useEffect(() => {
    if (typeof image !== 'object' || !font.css || !svgRef.current)
      return;
    let cancelled = false;
    svgToPng(svgRef.current).then(
      blob => !cancelled && setPng({ blob, of: image }),
      () => !cancelled && setPng({ of: image }),
    );
    return () => {
      cancelled = true;
    };
  }, [font.css, image]);
  const blob = png && png.of === image ? png.blob : undefined;

  if (error || font.failed || (png && png.of === image && !png.blob))
    return <p className="share-message" role="alert">{NOT_MADE}</p>;
  if (image === 'empty' || image === 'nomatch')
    return <UsageEmpty onClear={image === 'nomatch' ? onClearFilters : undefined} />;
  if (!image || !color || !font.css)
    return <p className="share-message">Loading…</p>;

  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob! })]);
      setCopied(blob);
    }
    catch {
      toast(COPY_REFUSED, 'error');
    }
  };
  const isCopied = blob !== undefined && copied === blob;

  return (
    <>
      <div className="share-frame">
        <ShareImage color={color} data={image} fontCss={font.css} measure={measureText} ref={svgRef} />
      </div>
      <label className="share-names">
        <Eye aria-hidden="true" size={18} />
        <span>Hide names</span>
        <input checked={hidden} className="switch" onChange={e => setHidden(e.target.checked)} role="switch" type="checkbox" />
      </label>
      <div className="share-actions">
        <button disabled={!blob} onClick={() => void copy()} type="button">
          {isCopied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
          {isCopied ? 'Copied' : 'Copy'}
        </button>
        <button className="primary" disabled={!blob} onClick={() => download(blob!, `claude-usage-${image.from}-${image.to}.png`)} type="button">
          <Download aria-hidden="true" size={16} />
          Download
        </button>
      </div>
    </>
  );
}

/** Share: a dialog on a wide window, a bottom sheet on a phone. Its content lives only while it is open. */
export function ShareDialog({ onClose, open, phone, request }: Props) {
  if (phone) {
    return (
      <Sheet label="Share" onClose={onClose} open={open && request !== undefined} title="Share">
        <div className="share-body">{request && <ShareBody {...request} />}</div>
      </Sheet>
    );
  }
  return (
    <Dialog.Root onOpenChange={next => !next && onClose()} open={open && request !== undefined}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className="dialog-popup share-dialog">
          <div className="share-head">
            <Dialog.Title className="share-title">Share</Dialog.Title>
            <Dialog.Close aria-label="Close" className="icon-button share-close">
              <X aria-hidden="true" size={18} />
            </Dialog.Close>
          </div>
          <div className="share-body">{request && <ShareBody {...request} />}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
