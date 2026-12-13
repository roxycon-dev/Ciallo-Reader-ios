import { useCallback, useEffect, useRef } from 'react';
import type { DiscoverController } from '@core/discover/controller';
import type { DiscoverEntry } from '@core/discover/models';
import type { BookSource } from '@core/source/bookSource';
import { useSourceCover } from '@ui/hooks/useSourceCover';

export function SourceCover({ url, title, source, entry, model }: { entry: DiscoverEntry; model: DiscoverController; url: string | null; title: string; source: BookSource | null }) {
  const { attach, image, failed, onError } = useSourceCover(url, source);
  const frame = useRef<HTMLDivElement | null>(null);
  const bind = useCallback((node: HTMLDivElement | null) => { frame.current = node; attach(node); }, [attach]);
  useEffect(() => {
    if (url || !frame.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((items) => {
      if (items.some((item) => item.isIntersecting)) { observer.disconnect(); model.ensureCover(entry); }
    });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [entry, model, url]);
  const status = !url ? 'empty' : failed ? 'failed' : image ? 'loaded' : 'loading';
  return <div className="discover-cover" ref={bind} data-cover-state={status}>
    {image ? <img key={image} src={image} alt={title} decoding="async" referrerPolicy="no-referrer" onError={onError} />
      : <span aria-hidden="true">{Array.from(title).slice(0, 16).join('')}</span>}
  </div>;
}
