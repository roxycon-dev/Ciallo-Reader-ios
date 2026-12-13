import { AppLanguage, getAppLanguage } from '@core/i18n';
import { getPrivacyService } from '@platform/privacyRuntime';
import { getBookRepository, useAppStore } from '@ui/state/appStore';
import { showToast } from '@ui/toast';
import { PrivacyPinOverlay } from './PrivacyWindows';

export function protectionRequiredMessage(): string {
  return getAppLanguage() === AppLanguage.EN ? 'Remove password protection first' : '请先取消密码保护';
}

function updateCategory(id: number, isProtected: boolean): void {
  useAppStore.setState((state) => ({
    categories: state.categories.map((category) => category.id === id ? { ...category, isProtected } : category),
  }));
}

/** Both management surfaces share exactly the same add-only action. */
export async function protectCategory(id: number): Promise<void> {
  const repo = getBookRepository();
  if (!repo) throw new Error('分类尚未准备好，请重试');
  await getPrivacyService().setCategoryProtected(id, async () => {
    await repo.setCategoryProtectedFlag(id, true);
    updateCategory(id, true);
  });
}

/** A temporary reading grant or the settings window cannot authorize removal. */
export function CategoryProtectionRemovalOverlay(props: {
  categoryId: number;
  onDismiss: () => void;
  onRemoved?: () => void;
}) {
  return (
    <PrivacyPinOverlay
      mode="VERIFY"
      verifyTitle={getAppLanguage() === AppLanguage.EN
        ? 'Enter PIN to remove protection'
        : '输入隐私密码以取消保护'}
      onPinSet={() => {}}
      onPinVerified={async (pin) => {
        try {
          const repo = getBookRepository();
          if (!repo) throw new Error('分类尚未准备好，请重试');
          const ok = await getPrivacyService().removeCategoryProtection(
            props.categoryId, pin, (id) => repo.setCategoryProtectedFlag(id, false),
          );
          if (ok) {
            updateCategory(props.categoryId, false);
            props.onRemoved?.();
          }
          return ok;
        } catch {
          props.onDismiss();
          showToast(getAppLanguage() === AppLanguage.EN ? 'Could not update protection' : '分类保护保存失败，请重试');
          return false;
        }
      }}
      onDismiss={props.onDismiss}
    />
  );
}
