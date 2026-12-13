import { describe, expect, it, vi } from 'vitest';
import { PrivacyService } from '@core/privacy/privacyService';
import { MemorySecureStore } from '@platform/web-mock/memorySecureStore';
import { InMemorySqliteDatabase } from '@platform/web-mock/inMemoryDb';
import { openAppDatabase } from '@core/db/openDatabase';
import { BookRepository } from '@core/library/bookRepository';

async function categoryFixture() {
  const db = new InMemorySqliteDatabase();
  await openAppDatabase({ db });
  const repo = new BookRepository(db);
  await repo.ensureDefaultCategory();
  await repo.addCategory('个人');
  const row = (await repo.getCategoryByName('个人'))!;
  await repo.setCategoryProtectedFlag(row.id!, true);
  return { db, repo, row };
}

describe('category privacy changes require fresh authorization (Android 1.6.15)', () => {
  it('never treats an existing reading grant as removal authority; revokes only the target grant', async () => {
    const service = new PrivacyService(new MemorySecureStore());
    const { repo, row } = await categoryFixture();
    const id = row.id!;
    await service.enable('123456');
    await service.unlockCategory(id, '123456');
    await service.unlockCategory(id + 1, '123456');
    const persist = vi.fn((key: number) => repo.setCategoryProtectedFlag(key, false));
    expect(await service.removeCategoryProtection(id, '654321', persist)).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    expect(service.getSnapshot().failures).toBe(1);
    expect((await repo.getCategoryByName(row.name))?.isProtected).toBe(1);
    expect(await service.removeCategoryProtection(id, '123456', persist)).toBe(true);
    expect(persist).toHaveBeenCalledExactlyOnceWith(id);
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([id + 1]);
    expect((await repo.getCategoryByName(row.name))?.isProtected).toBe(0);
  });

  it('fails closed when disabled, when backgrounded during verification, or when the write fails', async () => {
    const service = new PrivacyService(new MemorySecureStore());
    const persist = vi.fn(async () => { throw new Error('storage unavailable'); });
    expect(await service.removeCategoryProtection(7, '123456', persist)).toBe(false);
    await service.enable('123456');
    const pending = service.removeCategoryProtection(7, '123456', persist);
    service.lock();
    expect(await pending).toBe(false);
    expect(persist).not.toHaveBeenCalled();
    await service.unlockCategory(7, '123456');
    await expect(service.removeCategoryProtection(7, '123456', persist)).rejects.toThrow('storage unavailable');
    expect(service.getSnapshot().unlockedCategoryIds).toEqual([7]);
  });

  it('rejects a stale unprotected snapshot and a mismatched id before migrating any books', async () => {
    const { repo, row, db } = await categoryFixture();
    const exec = vi.spyOn(db, 'execute');
    expect(await repo.deleteCategory(row)).toBe(false);
    expect((await repo.getCategoryByName(row.name))?.isProtected).toBe(1);
    await repo.setCategoryProtectedFlag(row.id!, false);
    expect(await repo.deleteCategory({ ...row, id: row.id! + 1 })).toBe(false);
    expect(exec.mock.calls.some(([sql]) => sql.startsWith('UPDATE books SET category'))).toBe(false);
    expect(await repo.deleteCategory(row)).toBe(true);
    expect(await repo.getCategoryByName(row.name)).toBeNull();
    await expect(repo.setCategoryProtectedFlag(row.id!, false)).rejects.toThrow('分类已变更');
  });
});
