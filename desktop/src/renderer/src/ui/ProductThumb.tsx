import { ImageIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';

interface ProductThumbProps {
  readonly src: string | null;
  readonly alt: string;
  readonly className?: string;
}

/** Product image frame with subtle 1px inner outline and fallback icon. */
export function ProductThumb({ src, alt, className }: ProductThumbProps) {
  if (src === null) {
    return (
      <span
        aria-hidden="true"
        className={cx(
          'flex items-center justify-center bg-background-secondary-default text-foreground-icon-tertiary',
          className,
        )}
      >
        <ImageIcon className="size-5" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      decoding="async"
      className={cx(
        'bg-background-secondary-default object-cover outline-1 -outline-offset-1 outline-black/10',
        className,
      )}
    />
  );
}
