import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PrivacyState } from '@core/privacy/privacyService';
import { getPrivacyService } from '@platform/privacyRuntime';
import { getPlatform } from '@platform/index';
import { SettingsRepository } from '@core/settings/settingsRepository';

function canSeeFavorites(privacy: PrivacyState, protectedFavorites: boolean | null): boolean {
  return privacy.loaded && (!privacy.enabled || protectedFavorites === false || privacy.favoritesUnlocked);
}

function readProtection(): Promise<boolean | null> {
  return new SettingsRepository(getPlatform().db).getBoolean('favorites_protected', false).catch(() => null);
}

export async function readFavoriteVisibility(): Promise<boolean> {
  const service = getPrivacyService();
  const [privacy, protectedFavorites] = await Promise.all([
    service.ready().catch(() => null),
    readProtection(),
  ]);
  return privacy !== null && canSeeFavorites(service.getSnapshot(), protectedFavorites);
}

/** Protected favorites stay private until both preference loading and PIN authorization finish. */
export function useFavoriteVisibility(): boolean {
  const service = getPrivacyService(), privacy = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const [protectedFavorites, setProtectedFavorites] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void readProtection().then((value) => { if (!cancelled) setProtectedFavorites(value); });
    return () => { cancelled = true; };
  }, []);
  return canSeeFavorites(privacy, protectedFavorites);
}
