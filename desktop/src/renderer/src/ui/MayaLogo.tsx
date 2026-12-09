import mayaLogoSrc from '@/assets/maya-logo.jpg';
import { cx } from '@/utils/cx';

interface MayaLogoProps {
  readonly className?: string;
}

export function MayaLogo({ className }: MayaLogoProps) {
  return (
    <img
      src={mayaLogoSrc}
      alt="Maya"
      decoding="async"
      className={cx(
        'size-8 shrink-0 rounded-lg object-cover outline-1 -outline-offset-1 outline-black/10',
        className,
      )}
    />
  );
}
