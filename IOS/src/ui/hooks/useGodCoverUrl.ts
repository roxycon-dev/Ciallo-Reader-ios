import { useEffect, useState } from 'react';
import { releaseGodCoverUrl, resolveGodCoverUrl } from '@platform/godCoverStorage';

export function useGodCoverUrl(path: string | null, updatedAt: number): string | null {
  const [resolved, setResolved] = useState<{ path: string | null; updatedAt: number; url: string | null }>();
  useEffect(() => {
    let active = true;
    let cover: string | null = null;
    void resolveGodCoverUrl(path).then((url) => {
      if (!active) { releaseGodCoverUrl(url); return; }
      cover = url;
      setResolved({ path, updatedAt, url });
    });
    return () => { active = false; releaseGodCoverUrl(cover); };
  }, [path, updatedAt]);
  return resolved?.path === path && resolved.updatedAt === updatedAt ? resolved.url : null;
}
