import { registerPlugin, Capacitor, type PluginListenerHandle } from '@capacitor/core';

export interface NativeBgChapterPayload {
  id: string;
  chapter: number;
  title?: string;
  pages: number;
  providerId?: string;
  mangaId?: string;
  volume?: number;
  url?: string;
  referer?: string;
  language?: string;
}

export interface NativeBgJobPayload {
  jobId: string;
  kind: 'book' | 'manga';
  title: string;
  author: string;
  description: string;
  category: string;
  coverUrl?: string;
  tags?: string[];
  providerId?: string;
  sourceId?: string;
  epubUrl?: string;
  fallbackEpubUrl?: string;
  filterAds?: boolean;
  optimization?: string;
  status?: 'pending' | 'downloading';
  progressPercent?: number;
  progressMessage?: string;
  totalChapters?: number;
  completedChapters?: number;
  chapters?: NativeBgChapterPayload[];
}

export interface NativeJobSummary {
  jobId: string;
  kind: 'book' | 'manga';
  title: string;
  status: 'pending' | 'downloading' | 'completed' | 'error';
  progressPercent: number;
  progressMessage: string;
  totalChapters?: number;
  completedChapters?: number;
}

export interface NativeCompletedBookRecord {
  bookId: string;
  jobId: string;
  title: string;
  author?: string;
  description?: string;
  format: 'epub' | 'cbz';
  fileName: string;
  nativePath: string;
  localFolder?: string;
  series?: string;
  seriesOrder?: number;
  chapterNumber?: number;
  directoryType?: 'external' | 'data';
  fileSize: number;
  totalPages: number;
  providerId?: string;
  sourceId?: string;
  coverUrl?: string;
  tags?: string[];
  categoryIds: string[];
  completedAt: number;
}

interface BackgroundDownloadPluginInterface {
  enqueueJob(options: { jobJson: string }): Promise<{ started: boolean; jobId: string }>;
  cancelJob(options: { jobId: string }): Promise<void>;
  getQueueStatus(): Promise<{ jobs: NativeJobSummary[] }>;
  consumeCompletedBooks(): Promise<{ items: NativeCompletedBookRecord[] }>;
  addListener(
    eventName: 'bgDownloadProgress',
    listenerFunc: (summary: NativeJobSummary) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bgBookCompleted',
    listenerFunc: (record: NativeCompletedBookRecord) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bgJobFinished',
    listenerFunc: (evt: { jobId: string; status: string; error?: string }) => void
  ): Promise<PluginListenerHandle>;
}

const NativeBackgroundDownload =
  registerPlugin<BackgroundDownloadPluginInterface>('BackgroundDownload');

export function isNativeBackgroundAvailable(): boolean {
  return Capacitor.isNativePlatform();
}

export async function enqueueNativeJob(job: NativeBgJobPayload): Promise<boolean> {
  if (!isNativeBackgroundAvailable()) return false;
  try {
    await NativeBackgroundDownload.enqueueJob({ jobJson: JSON.stringify(job) });
    return true;
  } catch (err) {
    console.warn('[BackgroundDownloader] enqueueJob failed:', err);
    return false;
  }
}

export async function cancelNativeJob(jobId: string): Promise<void> {
  if (!isNativeBackgroundAvailable()) return;
  try {
    await NativeBackgroundDownload.cancelJob({ jobId });
  } catch {}
}

export async function getNativeQueueStatus(): Promise<NativeJobSummary[]> {
  if (!isNativeBackgroundAvailable()) return [];
  try {
    const res = await NativeBackgroundDownload.getQueueStatus();
    return Array.isArray(res?.jobs) ? res.jobs : [];
  } catch {
    return [];
  }
}

export async function consumeNativeCompletedBooks(): Promise<NativeCompletedBookRecord[]> {
  if (!isNativeBackgroundAvailable()) return [];
  try {
    const res = await NativeBackgroundDownload.consumeCompletedBooks();
    return Array.isArray(res?.items) ? res.items : [];
  } catch {
    return [];
  }
}

export function subscribeNativeDownloadEvents(handlers: {
  onProgress?: (summary: NativeJobSummary) => void;
  onBookCompleted?: (record: NativeCompletedBookRecord) => void;
  onJobFinished?: (evt: { jobId: string; status: string; error?: string }) => void;
}): () => void {
  if (!isNativeBackgroundAvailable()) return () => {};

  const handles: Promise<PluginListenerHandle>[] = [];
  if (handlers.onProgress) {
    handles.push(NativeBackgroundDownload.addListener('bgDownloadProgress', handlers.onProgress));
  }
  if (handlers.onBookCompleted) {
    handles.push(NativeBackgroundDownload.addListener('bgBookCompleted', handlers.onBookCompleted));
  }
  if (handlers.onJobFinished) {
    handles.push(NativeBackgroundDownload.addListener('bgJobFinished', handlers.onJobFinished));
  }

  return () => {
    handles.forEach(p => {
      p.then(h => h.remove()).catch(() => {});
    });
  };
}
