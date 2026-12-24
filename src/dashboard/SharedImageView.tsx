import type { ImageProps } from '@/dashboard/ImageFrame';
import type { SharedImage } from '@/dashboard/sharedImages';

import { AchievementsImage } from '@/dashboard/AchievementsImage';
import { sharedImageLabel } from '@/dashboard/sharedImages';
import { ShareImage } from '@/dashboard/ShareImage';
import { HoursImage, KindImage, NumbersImage, ProjectsImage } from '@/dashboard/YearImages';

/** Any of the images Share offers. */
export function SharedImageView({ image, ...props }: Omit<ImageProps, 'label'> & { image: SharedImage }) {
  const drawn = { ...props, label: sharedImageLabel(image) };
  switch (image.id) {
    case 'usage': return <ShareImage {...drawn} data={image.data} />;
    case 'projects': return <ProjectsImage {...drawn} data={image.data} />;
    case 'hours': return <HoursImage {...drawn} data={image.data} />;
    case 'kind': return <KindImage {...drawn} data={image.data} />;
    case 'numbers': return <NumbersImage {...drawn} data={image.data} />;
    case 'achievements': return <AchievementsImage {...drawn} data={image.data} />;
  }
}
