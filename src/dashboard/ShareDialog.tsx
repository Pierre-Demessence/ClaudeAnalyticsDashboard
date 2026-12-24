import { Dialog } from '@base-ui/react/dialog';
import { Check, Copy, Download, Eye, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { Achievements } from '@/core/achievements';
import type { RangeChoice, RangeContext } from '@/core/range';
import type { SeenName } from '@/dashboard/filtersData';
import type { SharedImage } from '@/dashboard/sharedImages';
import type { PickedFilters } from '@/dashboard/tabs';

import { includesNow, resolveRange } from '@/core/range';
import { yearRange } from '@/core/year';
import { useRangeData } from '@/dashboard/history';
import { achievementsImages, periodImages, yearImages } from '@/dashboard/sharedImages';
import { SharedImageView } from '@/dashboard/SharedImageView';
import { shareImageData } from '@/dashboard/shareImageData';
import { ShareStrip, ShareThumbs } from '@/dashboard/SharePick';
import { imageColors, loadImageFont, measureText, svgToPng } from '@/dashboard/sharePng';
import { Sheet } from '@/dashboard/Sheet';
import { UsageEmpty } from '@/dashboard/UsageEmpty';
import { useToast } from '@/dashboard/useToast';
import { yearImagesData } from '@/dashboard/yearData';
import '@/dashboard/share.css';

/** What the images are made of: the usage range, the filters and the unit picked, unless a year or the achievements are shared. */
export interface ShareRequest {
  /** The image is of these, whatever the range; `since` is the first stored day. */
  achievements?: { answer: Achievements; since: string };
  /** Whether the dashboard hides names: what the image's own switch starts as. */
  anonymous: boolean;
  choice: RangeChoice;
  ctx: RangeContext;
  filters?: PickedFilters;
  /** Changes when new calls may have changed a range that includes now. */
  generatedAt: string;
  /** The names of the picked values the range may lack. */
  seen?: ReadonlyMap<string, SeenName>;
  /** The images are of this whole year, in tokens, whatever the range and the filters. */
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

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // After the click has read it.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

interface ImagesProps {
  /** Absent while they load. */
  failed?: boolean;
  images?: 'empty' | 'nomatch' | SharedImage[];
  /** The Hide names switch; absent where no image holds a name. */
  names?: { hidden: boolean; onChange: (hidden: boolean) => void };
  phone: boolean;
  onClearFilters?: () => void;
}

/** The images: the one picked large, its Hide names switch, and Copy and Download. */
function ShareImages({ failed, images, names, onClearFilters, phone }: ImagesProps) {
  const [picked, setPicked] = useState<SharedImage['id']>();
  const font = useImageFont();
  const set = typeof images === 'object' ? images : undefined;
  const image = set?.find(({ id }) => id === picked) ?? set?.[0];
  const color = useMemo(() => set && imageColors(), [set]);

  const svgRef = useRef<SVGSVGElement>(null);
  // Made as soon as the image shows, so that Copy writes it within the click, as browsers require.
  const [png, setPng] = useState<{ blob?: Blob; of: SharedImage }>();
  const [copied, setCopied] = useState<Blob>();
  const toast = useToast();
  useEffect(() => {
    if (!image || !font.css || !svgRef.current)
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
  const made = png && png.of === image ? png : undefined;
  const blob = made?.blob;

  if (failed || font.failed || (made && !blob))
    return <p className="share-message" role="alert">{NOT_MADE}</p>;
  if (images === 'empty' || images === 'nomatch')
    return <UsageEmpty onClear={images === 'nomatch' ? onClearFilters : undefined} />;
  if (!set || !image || !color || !font.css)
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
  const pick = { color, image, images: set, onPick: setPicked };

  return (
    <>
      {phone && set.length > 1
        ? <ShareStrip {...pick} fontCss={font.css} ref={svgRef} />
        : (
            <div className="share-frame">
              <SharedImageView color={color} fontCss={font.css} image={image} measure={measureText} ref={svgRef} />
            </div>
          )}
      {!phone && set.length > 1 && <ShareThumbs {...pick} />}
      <div className="share-foot">
        {names && (
          <label className="share-names">
            <Eye aria-hidden="true" size={18} />
            <span>Hide names</span>
            <input checked={names.hidden} className="switch" onChange={e => names.onChange(e.target.checked)} role="switch" type="checkbox" />
          </label>
        )}
        <div className="share-actions">
          <button disabled={!blob} onClick={() => void copy()} type="button">
            {isCopied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
            {isCopied ? 'Copied' : 'Copy'}
          </button>
          <button className="primary" disabled={!blob} onClick={() => download(blob!, image.file)} type="button">
            <Download aria-hidden="true" size={16} />
            Download
          </button>
        </div>
      </div>
    </>
  );
}

/** Images made of what the server answers for a period or a year. */
function RangeImages({ phone, request: { anonymous, choice, ctx, filters, generatedAt, onClearFilters, seen, year } }: { phone: boolean; request: ShareRequest }) {
  // The dialog's own: it changes the images, never the dashboard's setting.
  const [hidden, setHidden] = useState(anonymous);
  const range = useMemo(() => (year === undefined ? resolveRange(choice, ctx) : yearRange(year, ctx)), [choice, ctx, year]);
  // The unit asks nothing of the server.
  const { unit: _unit, ...filter } = filters ?? {};
  const asked = year === undefined ? { filter, view: 'share' as const } : { view: 'year' as const };
  const { error, history, loading } = useRangeData(range, hidden, includesNow(range, ctx.now) ? generatedAt : undefined, asked);
  const images = useMemo(() => {
    if (!history || loading)
      return undefined;
    if (year === undefined) {
      const data = shareImageData({ choice, ctx, filters, hidden, history, seen });
      return typeof data === 'string' ? data : periodImages(data);
    }
    const data = yearImagesData(history, ctx, hidden);
    return typeof data === 'string' ? data : yearImages(data);
  }, [choice, ctx, filters, hidden, history, loading, seen, year]);
  return <ShareImages failed={error !== undefined} images={images} names={{ hidden, onChange: setHidden }} onClearFilters={onClearFilters} phone={phone} />;
}

function AchievementsImages({ achievements: { answer, since }, ctx, phone }: { achievements: NonNullable<ShareRequest['achievements']>; ctx: RangeContext; phone: boolean }) {
  const images = useMemo(() => achievementsImages(answer, since, ctx), [answer, ctx, since]);
  return <ShareImages images={images} phone={phone} />;
}

function ShareBody({ phone, request }: { phone: boolean; request: ShareRequest }) {
  const { achievements, ctx } = request;
  return achievements ? <AchievementsImages achievements={achievements} ctx={ctx} phone={phone} /> : <RangeImages phone={phone} request={request} />;
}

/** Share: a dialog on a wide window, a bottom sheet on a phone. Its content lives only while it is open. */
export function ShareDialog({ onClose, open, phone, request }: Props) {
  if (phone) {
    return (
      <Sheet label="Share" onClose={onClose} open={open && request !== undefined} title="Share">
        <div className="share-body">{request && <ShareBody phone={phone} request={request} />}</div>
      </Sheet>
    );
  }
  return (
    <Dialog.Root onOpenChange={next => !next && onClose()} open={open && request !== undefined}>
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop" />
        <Dialog.Popup className={request?.year === undefined ? 'dialog-popup share-dialog' : 'dialog-popup share-dialog share-set'}>
          <div className="share-head">
            <Dialog.Title className="share-title">Share</Dialog.Title>
            <Dialog.Close aria-label="Close" className="icon-button share-close">
              <X aria-hidden="true" size={18} />
            </Dialog.Close>
          </div>
          <div className="share-body">{request && <ShareBody phone={phone} request={request} />}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
