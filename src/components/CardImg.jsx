import { cardThumb } from '../utils/cardThumb';

/**
 * A card picture for lists and grids: a small copy, `w` pixels wide (about
 * twice the size it's shown at, for sharp screens). If the small copy can't be
 * loaded it tries the full picture once.
 */
export default function CardImg({ src, w = 360, alt = '', onError, ...rest }) {
  return (
    <img
      {...rest} src={cardThumb(src, w)} alt={alt} loading="lazy" decoding="async"
      onError={(e) => {
        if (src && e.currentTarget.dataset.full !== src && cardThumb(src, w) !== src) {
          e.currentTarget.dataset.full = src;
          e.currentTarget.src = src;
        } else onError?.(e);
      }}
    />
  );
}
