import { getLibraryRuntime } from '@core/library/libraryRuntime';
import type { FavoriteEntity } from '@core/library/favoriteTypes';
import { useSourceCover } from '@ui/hooks/useSourceCover';

/** A moved or damaged private thumbnail must not hide a working source cover. */
export function FavoriteCover({ favorite, className, alt }: {
  favorite: FavoriteEntity;
  className: string;
  alt: string;
}) {
  const source = getLibraryRuntime()?.sourceManager?.getSource(favorite.sourceId) ?? null;
  const local = favorite.localThumbPath?.trim() || null;
  const thumbnail = useSourceCover(local, source);
  const preferLocal = local !== null && !thumbnail.failed;
  const network = useSourceCover(preferLocal ? null : favorite.coverUrl, source);
  const { attach, image, onError } = preferLocal ? thumbnail : network;
  if (!image) return <span ref={attach} className={className} aria-hidden="true" />;
  return <img ref={attach} className={className} src={image} alt={alt}
    onError={onError} decoding="async" referrerPolicy="no-referrer" />;
}
