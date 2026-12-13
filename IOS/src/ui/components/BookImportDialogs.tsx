import { tr } from '@core/i18n';
import { useAppStore } from '@ui/state/appStore';
import { useBookImport } from '@ui/state/bookImport';
import { AcrylicDialog } from './AcrylicDialog';
import { AppButton } from './AppButton';

const dismissReport = () => useBookImport.setState({ report: null });

export function BookImportDialogs() {
  const { progress, report } = useBookImport();
  const dark = useAppStore((state) => state.autoNightMode);
  const surface = dark ? '#1C1C1E' : '#FFFFFF';
  if (progress) {
    const title = `${tr('正在导入书籍')} ${progress.completed}/${progress.total}`;
    return <AcrylicDialog surface={surface} surfaceAlpha={0.96} aria-label={title} title={<h2 style={{ margin: 0, fontSize: '1.2rem' }}>{title}</h2>} onDismissRequest={() => {}} data-testid="book_import_progress"
      text={<>
        <progress aria-label={tr('导入进度')} value={progress.completed} max={progress.total} style={{ width: '100%' }} />
        <p style={{ overflowWrap: 'anywhere', overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2 }}>{progress.fileName}</p>
      </>} />;
  }
  if (report) {
    const title = tr('导入结果');
    return <AcrylicDialog surface={surface} surfaceAlpha={0.96} aria-label={title} title={<h2 style={{ margin: 0, fontSize: '1.2rem' }}>{title}</h2>} onDismissRequest={dismissReport} data-testid="book_import_report"
      text={<p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '48dvh', overflowY: 'auto' }}>{report.message()}</p>}
      confirmButton={<AppButton onClick={dismissReport}>{tr('完成')}</AppButton>} />;
  }
  return null;
}
