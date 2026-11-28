import { useEffect, useState, useSyncExternalStore } from 'react';
import { openAppDatabase } from '@core/db/openDatabase';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import {
  attachGodMomentRepository,
  deleteGodMomentPersisted,
  getGodMomentsSnapshot,
  hydrateGodMomentsFromDb,
  subscribeGodMoments,
} from '@core/god/godMoments';
import { getPlatform } from '@platform/index';
import { ownedGodAlbumPath } from '@core/god/godTypes';
import { removeOwnedGodCover } from '@platform/godCoverStorage';
import { showToast } from '@ui/toast';

export function useGodMoments() {
  const moments = useSyncExternalStore(subscribeGodMoments, getGodMomentsSnapshot);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const { db } = getPlatform();
    void openAppDatabase({ db }).then(async () => {
      if (!active) return;
      attachGodMomentRepository(new GodMomentRepository(db));
      await hydrateGodMomentsFromDb();
    }).catch(() => {}).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);
  return { moments, ready };
}

export async function removeRankedGodMoment(id: number): Promise<void> {
  try {
    const deleted = await deleteGodMomentPersisted(id);
    if (deleted) await Promise.all([
      removeOwnedGodCover(deleted.coverPath),
      removeOwnedGodCover(ownedGodAlbumPath(deleted.coverSource)),
    ]);
    showToast('已移除神回');
  } catch {
    showToast('无法移除神回，请重试');
  }
}
