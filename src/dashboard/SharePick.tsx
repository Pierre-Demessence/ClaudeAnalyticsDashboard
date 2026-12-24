import type { Ref } from 'react';

import { useLayoutEffect, useRef } from 'react';

import type { SharedImage } from '@/dashboard/sharedImages';

import { sharedImageLabel } from '@/dashboard/sharedImages';
import { SharedImageView } from '@/dashboard/SharedImageView';
import { measureText } from '@/dashboard/sharePng';

interface Props {
  color: (variable: string) => string;
  /** The one picked. */
  image: SharedImage;
  images: readonly SharedImage[];
  onPick: (id: SharedImage['id']) => void;
}

/** A small picture of each image of a set, under the one picked. */
export function ShareThumbs({ color, image, images, onPick }: Props) {
  return (
    <div aria-label="Image" className="share-thumbs" role="group">
      {images.map(each => (
        <button aria-pressed={each === image} className="share-thumb" key={each.id} onClick={() => onPick(each.id)} type="button">
          <span aria-hidden="true"><SharedImageView color={color} image={each} measure={measureText} /></span>
          {each.name}
        </button>
      ))}
    </div>
  );
}

/** The images of a set side by side, swiped on a phone: the one in the middle is the one picked. */
export function ShareStrip({ color, fontCss, image, images, onPick, ref }: Props & { fontCss: string; ref: Ref<SVGSVGElement> }) {
  const stripRef = useRef<HTMLDivElement>(null);
  const centerOf = (slide: HTMLElement) => slide.offsetLeft + slide.offsetWidth / 2;

  // Back from a reload of its data, the strip opens on the image it was at.
  const openAtRef = useRef(images.indexOf(image));
  useLayoutEffect(() => {
    const strip = stripRef.current!;
    if (openAtRef.current > 0)
      strip.scrollTo({ behavior: 'instant', left: centerOf(strip.children[openAtRef.current] as HTMLElement) - strip.clientWidth / 2 });
  }, []);

  const pickMiddle = () => {
    const strip = stripRef.current!;
    const middle = strip.scrollLeft + strip.clientWidth / 2;
    const away = [...strip.children].map(slide => Math.abs(centerOf(slide as HTMLElement) - middle));
    onPick(images[away.indexOf(Math.min(...away))]!.id);
  };

  return (
    <>
      <div aria-label="Image" className="share-strip" onScroll={pickMiddle} ref={stripRef} role="group">
        {images.map(each => (
          <button
            aria-label={sharedImageLabel(each)}
            aria-pressed={each === image}
            className="share-slide"
            key={each.id}
            // The scroll it starts picks the image, as a swipe does.
            onClick={e => (stripRef.current!.scrollLeft = centerOf(e.currentTarget) - stripRef.current!.clientWidth / 2)}
            type="button"
          >
            <SharedImageView color={color} fontCss={each === image ? fontCss : undefined} image={each} measure={measureText} ref={each === image ? ref : undefined} />
          </button>
        ))}
      </div>
      <div className="share-at">
        {image.name}
        <span aria-hidden="true" className="share-dots">
          {images.map(each => <span className={each === image ? 'on' : undefined} key={each.id} />)}
        </span>
      </div>
    </>
  );
}
