import { create } from 'zustand';
import type { BookImportProgress, BookImportReport } from '@core/data/startupDiagnostics';

export const useBookImport = create<{ progress: BookImportProgress | null; report: BookImportReport | null }>(() => ({
  progress: null,
  report: null,
}));
