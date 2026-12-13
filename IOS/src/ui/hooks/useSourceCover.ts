import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookSource } from '@core/source/bookSource';
import { isImportedMediaReference } from '@core/source/js/importedComicSourceNetwork';
import { getPlatform } from '@platform/index';
import { createFileInlineImageDecoder } from '@platform/readerImageResolver';
import { normalizeCoverUrl, sourceCoverLoader } from '@platform/sourceCover';

interface CoverState {
  path: string;
  source: BookSource | null;
  image: string | null;
  fallback: string | null;
  blob: Blob | null;
}

/** Observe the stable cover frame, including frames first attached after a detail sheet opens. */
export function useSourceCover(url: string | null, source: BookSource | null) {
  const path = url ? normalizeCoverUrl(url) : '';
  const target = useRef<HTMLElement | null>(null);
  const observe = useRef<((element: HTMLElement | null) => void) | null>(null);
  const attach = useCallback((element: HTMLElement | null) => {
    target.current = element;
    observe.current?.(element);
  }, []);
  const [state, setState] = useState<CoverState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = state?.path === path && state.source === source ? state : null;
  const failed = current !== null && !current.image;
  const retry = useCallback(() => {
    setState(null);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!failed || typeof window === 'undefined') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [failed, retry]);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    let started = false;
    let objectUrl: string | undefined;
    let decoder: ReturnType<typeof createFileInlineImageDecoder> | undefined;
    let observer: IntersectionObserver | undefined;
    const load = async () => {
      const platform = getPlatform();
      if (isImportedMediaReference(path) || /^https?:/i.test(path)) {
        const { blob, fallback } = await sourceCoverLoader(platform.http).load(path, source, signal);
        if (signal.aborted) return;
        if (blob && typeof URL.createObjectURL === 'function') objectUrl = URL.createObjectURL(blob);
        setState({ path, source, image: objectUrl ?? fallback, fallback: objectUrl ? fallback : null, blob });
      } else {
        decoder = createFileInlineImageDecoder(platform.fs);
        const image = await decoder.resolve(path);
        if (!signal.aborted) setState({ path, source, image, fallback: null, blob: null });
      }
    };
    const start = () => {
      if (started || signal.aborted) return;
      started = true;
      observer?.disconnect();
      void load().catch(() => {
        if (!signal.aborted) setState({ path, source, image: null, fallback: null, blob: null });
      });
    };
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting && entry.target === target.current)) start();
      }, { rootMargin: '240px 0px' });
    }
    observe.current = (element) => {
      observer?.disconnect();
      if (!element || started) return;
      if (observer) observer.observe(element);
      else start();
    };
    observe.current(target.current);
    return () => {
      observe.current = null;
      controller.abort();
      observer?.disconnect();
      decoder?.dispose();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, source, attempt]);

  const onError = useCallback(() => {
    if (!current?.image) return;
    if (current.blob) sourceCoverLoader(getPlatform().http).invalidate(path, source, current.blob);
    setState((previous) => previous === current
      ? { ...current, image: current.fallback, blob: null, fallback: null }
      : previous);
  }, [current, path, source]);
  return { attach, image: current?.image ?? null, failed, onError, retry };
}
