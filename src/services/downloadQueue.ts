import JSZip from 'jszip';
import { SPANISH_CATALOG, type CatalogItem } from './catalogData';
import { importBookFile } from './bookImporter';
import { findVerifiedGutenbergId, subscribeDownloadProgress } from './catalog/generators';
import { fetchOfficialCoverUrl, fetchCoverBlob } from './coverFetcher';
import {
  deleteBook,
  getAllBooks,
  getBookFile,
  getSettings,
  sanitizeFileName,
  saveBook,
} from './storage';
import { downloadAndMergeNewEpisodes, type ChapterInfo } from './mangaUpdateService';
import { httpGetBlob } from './httpClient';
import { getProvider } from './providers/providerRegistry';
import type { ProviderId } from './providers/types';
import { processMangaPage } from './imageProcessor';
import { parseEpubFile } from './parsers/epubParser';
import { resolveInternetArchiveEpubUrl } from './internetArchiveService';
import {
  cancelNativeJob,
  consumeNativeCompletedBooks,
  getNativeQueueStatus,
  isNativeBackgroundAvailable,
  enqueueNativeJob,
  subscribeNativeDownloadEvents,
  type NativeCompletedBookRecord,
} from './backgroundDownloader';
import type { Book, ImageOptimizationMode, MangaPackagingMode } from '../types';

export interface QueueItem {
  id: string;
  item: CatalogItem;
  selectedChapters?: ChapterInfo[];
  packagingMode?: MangaPackagingMode;
  status: 'pending' | 'downloading' | 'completed' | 'error';
  error?: string;
  progressPercent: number;
  progressMessage?: string;
  totalChapters?: number;
  completedChapters?: number;
  filteredAdsCount?: number;
  savedBytes?: number;
  addedAt: number;
  completedAt?: number;
  isNativeBackground?: boolean;
  placeholderBookId?: string;
}

export interface QueueState {
  activeItem: QueueItem | null;
  pendingItems: QueueItem[];
  completedItems: QueueItem[];
  errorItems: QueueItem[];
  items: QueueItem[];
  completedCount: number;
  totalCount: number;
  isProcessing: boolean;
  lastCompletedItem?: CatalogItem;
}

export interface DownloadEvent {
  type: 'enqueued' | 'completed' | 'error';
  item: QueueItem;
  title: string;
  count?: number;
}

type QueueListener = (status: QueueState) => void;
type DownloadEventListener = (event: DownloadEvent) => void;

class DownloadQueueService {
  private queue: QueueItem[] = [];
  private isProcessing = false;
  private listeners: Set<QueueListener> = new Set();
  private eventListeners: Set<DownloadEventListener> = new Set();
  private onLibraryRefreshNeeded?: () => Promise<any>;
  private isCancelledMap: Map<string, boolean> = new Map();
  private nativeUnsubscribe: (() => void) | null = null;

  constructor() {
    this.loadFromStorage();

    subscribeDownloadProgress((_title, message, percent) => {
      const active = this.queue.find(q => q.status === 'downloading' && !q.isNativeBackground);
      if (active && (!active.selectedChapters || active.selectedChapters.length === 0)) {
        active.progressMessage = message;
        active.progressPercent = Math.max(active.progressPercent, percent);
        this.updateLockedPlaceholderProgress(active);
        this.saveToStorage();
        this.notify();
      }
    });

    if (isNativeBackgroundAvailable()) {
      this.nativeUnsubscribe = subscribeNativeDownloadEvents({
        onProgress: summary => {
          const target = this.queue.find(q => q.id === summary.jobId);
          if (!target) return;
          target.status = 'downloading';
          target.progressPercent = summary.progressPercent;
          target.progressMessage = summary.progressMessage;
          if (summary.completedChapters !== undefined) {
            target.completedChapters = summary.completedChapters;
          }
          this.updateLockedPlaceholderProgress(target);
          this.saveToStorage();
          this.notify();
        },
        onBookCompleted: async () => {
          await this.syncNativeCompletedBooks();
        },
        onJobFinished: async evt => {
          const target = this.queue.find(q => q.id === evt.jobId);
          await this.syncNativeCompletedBooks();
          if (!target) return;

          if (evt.status === 'completed') {
            target.status = 'completed';
            target.progressPercent = 100;
            target.completedAt = Date.now();
            target.progressMessage = '¡Descarga completada al 100%!';
            this.notifyEvent('completed', target);
          } else {
            target.status = 'error';
            target.error = evt.error || 'Descarga interrumpida';
            target.progressMessage = `Error: ${target.error}`;
            if (target.placeholderBookId) {
              await deleteBook(target.placeholderBookId).catch(() => {});
            }
            this.notifyEvent('error', target);
          }
          this.saveToStorage();
          this.notify();
          if (this.onLibraryRefreshNeeded) {
            await this.onLibraryRefreshNeeded();
          }
        },
      });
    }

    // Auto-resume pending JS downloads & sync native background completions on boot
    setTimeout(async () => {
      await this.syncNativeCompletedBooks();
      if (this.queue.some(q => q.status === 'pending' && !q.isNativeBackground)) {
        this.processNext();
      }
    }, 600);
  }

  public dispose() {
    if (this.nativeUnsubscribe) {
      this.nativeUnsubscribe();
      this.nativeUnsubscribe = null;
    }
  }

  private async updateLockedPlaceholderProgress(q: QueueItem) {
    if (!q.placeholderBookId) return;
    try {
      const all = await getAllBooks();
      const target = all.find(b => b.id === q.placeholderBookId && b.isDownloading);
      if (target) {
        await saveBook({
          ...target,
          downloadProgress: q.progressPercent,
          downloadStatusMessage: q.progressMessage,
        });
      }
    } catch {}
  }

  private async importNativeRecord(rec: NativeCompletedBookRecord): Promise<void> {
    const existingBooks = await getAllBooks();

    // Remove any locked placeholder matching this job or title
    const matchingPlaceholder = existingBooks.find(
      b =>
        b.isDownloading &&
        (b.downloadQueueId === rec.jobId ||
          (b.title.trim().toLowerCase() === rec.title.trim().toLowerCase() && !rec.chapterNumber))
    );
    if (matchingPlaceholder) {
      await deleteBook(matchingPlaceholder.id).catch(() => {});
    }

    // Check if this exact chapter/book already exists
    const alreadyExists = existingBooks.some(
      b =>
        !b.isDownloading &&
        ((rec.chapterNumber !== undefined &&
          b.series?.trim().toLowerCase() === (rec.series || '').trim().toLowerCase() &&
          b.chapterNumber === rec.chapterNumber) ||
          (rec.chapterNumber === undefined &&
            b.title.trim().toLowerCase() === rec.title.trim().toLowerCase() &&
            b.format === rec.format))
    );
    if (alreadyExists) return;

    let totalPages = rec.totalPages || 1;
    let coverUrl = rec.coverUrl;
    let description = rec.description;

    // For native EPUBs, parse exact page count & metadata from the saved native file if accessible
    if (rec.format === 'epub') {
      try {
        const buf = await getBookFile(`file_${rec.bookId}`, {
          id: rec.bookId,
          fileName: rec.fileName,
          nativePath: rec.nativePath,
          localFolder: rec.localFolder,
        });
        if (buf) {
          const meta = await parseEpubFile(buf);
          if (meta.totalPages > 1) totalPages = meta.totalPages;
          if (!coverUrl && meta.coverUrl) coverUrl = meta.coverUrl;
          if (!description && meta.description) description = meta.description;
        }
      } catch {}
    }

    const newBook: Book = {
      id: rec.bookId,
      title: rec.title,
      author: rec.author || 'Autor',
      format: rec.format,
      fileName: rec.fileName,
      fileSize: rec.fileSize,
      dateAdded: rec.completedAt || Date.now(),
      currentPage: 1,
      totalPages,
      progress: 0,
      coverUrl,
      categoryIds: rec.categoryIds && rec.categoryIds.length > 0 ? rec.categoryIds : [rec.format === 'cbz' ? 'cat-manga' : 'cat-books'],
      tags: rec.tags,
      fileStorageKey: `file_${rec.bookId}`,
      description,
      bookmarks: [],
      series: rec.series,
      seriesOrder: rec.seriesOrder,
      chapterNumber: rec.chapterNumber,
      localFolder: rec.localFolder,
      nativePath: rec.nativePath,
      providerId: rec.providerId,
      sourceId: rec.sourceId,
      isDownloading: false,
      downloadProgress: 100,
    };

    await saveBook(newBook);
  }

  public async syncNativeCompletedBooks(): Promise<void> {
    if (!isNativeBackgroundAvailable()) return;
    try {
      const completed = await consumeNativeCompletedBooks();
      if (completed.length > 0) {
        for (const rec of completed) {
          await this.importNativeRecord(rec);
        }
        if (this.onLibraryRefreshNeeded) {
          await this.onLibraryRefreshNeeded();
        }
      }

      const activeNative = await getNativeQueueStatus();
      const activeIds = new Set(activeNative.map(j => j.jobId));
      let queueMutated = false;

      for (const q of this.queue) {
        if (q.isNativeBackground && (q.status === 'pending' || q.status === 'downloading')) {
          const live = activeNative.find(j => j.jobId === q.id);
          if (live) {
            q.status = live.status;
            q.progressPercent = live.progressPercent;
            q.progressMessage = live.progressMessage;
            if (live.completedChapters !== undefined) {
              q.completedChapters = live.completedChapters;
            }
            queueMutated = true;
          } else if (!activeIds.has(q.id)) {
            q.status = 'completed';
            q.progressPercent = 100;
            q.completedAt = q.completedAt || Date.now();
            q.progressMessage = '¡Descarga completada al 100%!';
            if (q.placeholderBookId) {
              await deleteBook(q.placeholderBookId).catch(() => {});
            }
            queueMutated = true;
          }
        }
      }

      if (queueMutated) {
        this.saveToStorage();
        this.notify();
        if (this.onLibraryRefreshNeeded) {
          await this.onLibraryRefreshNeeded();
        }
      }
    } catch (err) {
      console.warn('[DownloadQueue] syncNativeCompletedBooks error:', err);
    }
  }

  private saveToStorage() {
    try {
      const activeOrPending = this.queue.filter(q => q.status !== 'completed');
      const completed = this.queue.filter(q => q.status === 'completed').slice(0, 50);
      const toSave = [...activeOrPending, ...completed];

      const serializable = toSave.map(q => ({
        id: q.id,
        item: {
          id: q.item.id,
          title: q.item.title,
          author: q.item.author,
          category: q.item.category,
          genre: q.item.genre,
          description: q.item.description,
          format: q.item.format,
          coverUrl: q.item.coverUrl,
          coverGradient: q.item.coverGradient,
          badgeText: q.item.badgeText,
          totalPages: q.item.totalPages,
          providerId: q.item.providerId,
          sourceId: q.item.sourceId,
          sourceUrl: q.item.sourceUrl,
          epubUrl: q.item.epubUrl,
          gutenbergId: q.item.gutenbergId,
          iaIdentifier: q.item.iaIdentifier,
        },
        selectedChapters: q.selectedChapters,
        packagingMode: q.packagingMode,
        status: q.status,
        error: q.error,
        progressPercent: q.progressPercent,
        progressMessage: q.progressMessage,
        totalChapters: q.totalChapters,
        completedChapters: q.completedChapters,
        filteredAdsCount: q.filteredAdsCount,
        savedBytes: q.savedBytes,
        addedAt: q.addedAt,
        completedAt: q.completedAt,
        isNativeBackground: q.isNativeBackground,
        placeholderBookId: q.placeholderBookId,
      }));
      localStorage.setItem('reader_download_queue_v2', JSON.stringify(serializable));
    } catch (e) {
      console.warn('[DownloadQueue] saveToStorage error:', e);
    }
  }

  private loadFromStorage() {
    try {
      const raw = localStorage.getItem('reader_download_queue_v2');
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      this.queue = parsed.map(q => {
        const catItem = SPANISH_CATALOG.find(c => c.id === q.item?.id);
        const gutId =
          q.item?.gutenbergId ||
          (q.item?.id?.startsWith('cat-gut-')
            ? parseInt(q.item.id.replace('cat-gut-', ''), 10)
            : findVerifiedGutenbergId(q.item?.title || ''));

        const iaId =
          q.item?.iaIdentifier ||
          (q.item?.id?.startsWith('cat-ia-') ? q.item.id.replace('cat-ia-', '') : undefined);

        const restoredItem: CatalogItem = {
          ...q.item,
          gutenbergId: gutId || undefined,
          iaIdentifier: iaId,
          createFile:
            catItem?.createFile ||
            (iaId
              ? async onProgress => {
                  onProgress?.('Localizando EPUB en Internet Archive...', 15);
                  const epubUrl = q.item?.epubUrl || (await resolveInternetArchiveEpubUrl(iaId));
                  onProgress?.('Descargando libro completo (EPUB)...', 45);
                  const blob = await httpGetBlob(epubUrl, { timeoutMs: 45000 });
                  if (!blob || blob.size < 4000) {
                    throw new Error('Error al descargar EPUB de Internet Archive.');
                  }
                  return new File([blob], `${q.item.title}.epub`, { type: 'application/epub+zip' });
                }
              : gutId
              ? async onProgress => {
                  onProgress?.('Descargando libro íntegro (EPUB)...', 40);
                  const epubUrl =
                    q.item?.epubUrl || `https://www.gutenberg.org/ebooks/${gutId}.epub3.images`;
                  let blob: Blob | null = null;
                  try {
                    blob = await httpGetBlob(epubUrl, { timeoutMs: 40000 });
                  } catch {
                    const fallbackUrl = `https://www.gutenberg.org/ebooks/${gutId}.epub.noimages`;
                    blob = await httpGetBlob(fallbackUrl, { timeoutMs: 40000 });
                  }
                  if (!blob || blob.size < 4000) {
                    throw new Error('Error al descargar EPUB de Project Gutenberg.');
                  }
                  return new File([blob], `${q.item.title}.epub`, { type: 'application/epub+zip' });
                }
              : undefined),
        };

        const item: QueueItem = {
          ...q,
          item: restoredItem,
          status:
            q.isNativeBackground
              ? q.status
              : q.status === 'downloading'
              ? 'pending'
              : q.status,
          progressMessage:
            !q.isNativeBackground && q.status === 'downloading'
              ? 'Reanudando descarga...'
              : q.progressMessage,
        };
        return item;
      });
    } catch (e) {
      console.warn('[DownloadQueue] loadFromStorage error:', e);
    }
  }

  public onDownloadEvent(listener: DownloadEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private notifyEvent(type: 'enqueued' | 'completed' | 'error', item: QueueItem, count?: number) {
    this.eventListeners.forEach(listener => {
      try {
        listener({
          type,
          item,
          title: item.item.title,
          count: count ?? item.selectedChapters?.length ?? 1,
        });
      } catch (e) {
        console.error('[DownloadQueue] Event listener error:', e);
      }
    });
  }

  public setRefreshHandler(handler: () => Promise<any>) {
    this.onLibraryRefreshNeeded = handler;
  }

  public subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const state = this.getState();
    this.listeners.forEach(l => {
      try {
        l(state);
      } catch (e) {
        console.error('[DownloadQueue] Listener error:', e);
      }
    });
  }

  public getState(): QueueState {
    const activeItem = this.queue.find(q => q.status === 'downloading') || null;
    const pendingItems = this.queue.filter(q => q.status === 'pending');
    const completedItems = this.queue
      .filter(q => q.status === 'completed')
      .sort((a, b) => (b.completedAt || b.addedAt) - (a.completedAt || a.addedAt));
    const errorItems = this.queue.filter(q => q.status === 'error');
    const anyActive = Boolean(activeItem || this.isProcessing);

    return {
      activeItem,
      pendingItems,
      completedItems,
      errorItems,
      items: [...this.queue],
      completedCount: completedItems.length,
      totalCount: this.queue.length,
      isProcessing: anyActive,
      lastCompletedItem: completedItems[0]?.item,
    };
  }

  public getQueuedChaptersForSeries(seriesName: string): {
    chapter: number;
    title: string;
    isDownloading: boolean;
    percent: number;
    message: string;
  }[] {
    const norm = seriesName.trim().toLowerCase();
    const out: {
      chapter: number;
      title: string;
      isDownloading: boolean;
      percent: number;
      message: string;
    }[] = [];

    for (const q of this.queue) {
      if (q.status !== 'pending' && q.status !== 'downloading') continue;
      if (q.item.title.trim().toLowerCase() !== norm) continue;
      if (!q.selectedChapters) continue;

      const doneCount = q.completedChapters || 0;
      q.selectedChapters.forEach((ch, idx) => {
        if (idx >= doneCount) {
          const isCurrent = q.status === 'downloading' && idx === doneCount;
          out.push({
            chapter: ch.chapter,
            title: ch.title || `Capítulo ${ch.chapter}`,
            isDownloading: isCurrent,
            percent: isCurrent ? q.progressPercent : 0,
            message: isCurrent
              ? q.progressMessage || 'Descargando...'
              : 'En cola de descarga',
          });
        }
      });
    }
    return out;
  }

  public isItemQueued(itemId: string): boolean {
    return this.queue.some(
      q => q.item.id === itemId && (q.status === 'pending' || q.status === 'downloading')
    );
  }

  private async createLockedBookPlaceholder(item: CatalogItem, queueId: string): Promise<string> {
    const placeholderId = `downloading_${queueId}`;
    const placeholderBook: Book = {
      id: placeholderId,
      title: item.title,
      author: item.author,
      format: item.format,
      fileName: `${sanitizeFileName(item.title)}.${item.format}`,
      fileSize: 0,
      dateAdded: Date.now(),
      currentPage: 1,
      totalPages: item.totalPages || 100,
      progress: 0,
      coverUrl: item.coverUrl,
      categoryIds: [item.category === 'libros' ? 'cat-books' : 'cat-manga'],
      tags: item.tags,
      fileStorageKey: '',
      description: item.description,
      bookmarks: [],
      isDownloading: true,
      downloadProgress: 2,
      downloadStatusMessage: 'Descargando archivo completo...',
      downloadQueueId: queueId,
    };
    await saveBook(placeholderBook);
    if (this.onLibraryRefreshNeeded) {
      await this.onLibraryRefreshNeeded();
    }
    return placeholderId;
  }

  public enqueue(
    item: CatalogItem,
    selectedChapters?: ChapterInfo[],
    packagingMode?: MangaPackagingMode
  ): string {
    const existing = this.queue.find(
      q => q.item.id === item.id && (q.status === 'pending' || q.status === 'downloading')
    );
    if (existing) {
      if (selectedChapters && selectedChapters.length > 0) {
        existing.selectedChapters = selectedChapters;
        existing.totalChapters = selectedChapters.length;
        if (packagingMode) existing.packagingMode = packagingMode;
        this.saveToStorage();
        this.notify();
      }
      return existing.id;
    }

    const id = `${item.id}_${Date.now()}`;
    this.isCancelledMap.set(id, false);

    const newItem: QueueItem = {
      id,
      item,
      selectedChapters,
      packagingMode,
      status: 'pending',
      progressPercent: 2,
      progressMessage: 'En cola de descarga...',
      totalChapters: selectedChapters?.length || 1,
      completedChapters: 0,
      filteredAdsCount: 0,
      savedBytes: 0,
      addedAt: Date.now(),
    };

    this.queue.push(newItem);
    this.saveToStorage();
    this.notify();
    this.notifyEvent('enqueued', newItem, selectedChapters?.length);

    this.dispatchJob(newItem);
    return id;
  }

  private async dispatchJob(newItem: QueueItem) {
    const item = newItem.item;
    const settings = await getSettings();
    const pkgMode: MangaPackagingMode =
      newItem.packagingMode || settings.mangaPackagingMode || 'per-chapter';

    // Option B: lock single book immediately until 100% downloaded
    if (item.category === 'libros') {
      newItem.placeholderBookId = await this.createLockedBookPlaceholder(item, newItem.id);
      this.saveToStorage();
    }

    // Native Android Background ForegroundService (survives closing the app!)
    if (isNativeBackgroundAvailable()) {
      const gutId = item.gutenbergId || findVerifiedGutenbergId(item.title);
      const iaId =
        item.iaIdentifier ||
        (item.id.startsWith('cat-ia-') ? item.id.replace('cat-ia-', '') : undefined);

      let directEpubUrl =
        item.epubUrl || (gutId ? `https://www.gutenberg.org/ebooks/${gutId}.epub3.images` : undefined);
      const fallbackEpubUrl = gutId
        ? `https://www.gutenberg.org/ebooks/${gutId}.epub.noimages`
        : undefined;

      if (item.category === 'libros' && !directEpubUrl && iaId) {
        try {
          newItem.progressMessage = 'Localizando EPUB en Internet Archive...';
          this.notify();
          directEpubUrl = await resolveInternetArchiveEpubUrl(iaId);
          item.epubUrl = directEpubUrl;
        } catch (err: any) {
          newItem.status = 'error';
          newItem.error = err?.message || 'No hay archivo EPUB público disponible en Internet Archive.';
          if (newItem.placeholderBookId) {
            await deleteBook(newItem.placeholderBookId).catch(() => {});
            newItem.placeholderBookId = undefined;
            this.onLibraryRefreshNeeded?.();
          }
          this.saveToStorage();
          this.notify();
          return;
        }
      }

      if (item.category === 'libros' && directEpubUrl) {
        const started = await enqueueNativeJob({
          jobId: newItem.id,
          kind: 'book',
          title: item.title,
          author: item.author,
          description: item.description,
          category: item.category,
          coverUrl: item.coverUrl,
          tags: item.tags,
          epubUrl: directEpubUrl,
          fallbackEpubUrl,
          status: 'pending',
          progressPercent: 2,
          progressMessage: 'Descargando en segundo plano...',
        });
        if (started) {
          newItem.isNativeBackground = true;
          newItem.status = 'downloading';
          this.saveToStorage();
          this.notify();
          return;
        }
      } else if (
        item.category !== 'libros' &&
        pkgMode === 'per-chapter' &&
        newItem.selectedChapters &&
        newItem.selectedChapters.length > 0
      ) {
        const started = await enqueueNativeJob({
          jobId: newItem.id,
          kind: 'manga',
          title: item.title,
          author: item.author,
          description: item.description,
          category: item.category,
          coverUrl: item.coverUrl,
          tags: item.tags,
          providerId: item.providerId,
          sourceId: item.sourceId,
          filterAds: settings.filterAdPages !== false,
          optimization: settings.imageOptimization || 'balanced',
          status: 'pending',
          progressPercent: 2,
          progressMessage: 'Descargando episodios en segundo plano...',
          totalChapters: newItem.selectedChapters.length,
          completedChapters: 0,
          chapters: newItem.selectedChapters.map(ch => ({
            id: ch.id,
            chapter: ch.chapter,
            title: ch.title,
            pages: ch.pages,
            providerId: ch.providerId,
            mangaId: ch.mangaId,
            volume: ch.volume,
            url: ch.url,
            referer: ch.referer,
            language: ch.language || 'es',
          })),
        });
        if (started) {
          newItem.isNativeBackground = true;
          newItem.status = 'downloading';
          this.saveToStorage();
          this.notify();
          return;
        }
      }
    }

    this.processNext();
  }

  public cancel(id: string) {
    this.isCancelledMap.set(id, true);
    const item = this.queue.find(q => q.id === id);
    if (!item) return;

    if (item.isNativeBackground) {
      cancelNativeJob(id);
    }

    if (item.placeholderBookId) {
      deleteBook(item.placeholderBookId).then(() => {
        this.onLibraryRefreshNeeded?.();
      }).catch(() => {});
    }

    if (item.status === 'pending') {
      this.queue = this.queue.filter(q => q.id !== id);
    } else if (item.status === 'downloading') {
      item.status = 'error';
      item.error = 'Descarga cancelada por el usuario';
    }
    this.saveToStorage();
    this.notify();
  }

  public retry(id: string) {
    const item = this.queue.find(q => q.id === id);
    if (!item) return;
    this.isCancelledMap.set(id, false);
    item.status = 'pending';
    item.error = undefined;
    item.progressPercent = 0;
    item.progressMessage = 'Reintentando...';
    this.saveToStorage();
    this.notify();
    this.dispatchJob(item);
  }

  public clearCompleted() {
    this.queue = this.queue.filter(q => q.status !== 'completed');
    this.saveToStorage();
    this.notify();
  }

  public remove(id: string) {
    this.queue = this.queue.filter(q => q.id !== id);
    this.saveToStorage();
    this.notify();
  }

  private async processNext() {
    if (this.isProcessing) return;

    const next = this.queue.find(q => q.status === 'pending' && !q.isNativeBackground);
    if (!next) return;

    if (this.isCancelledMap.get(next.id)) {
      next.status = 'error';
      next.error = 'Descarga cancelada';
      this.notify();
      return;
    }

    this.isProcessing = true;
    next.status = 'downloading';
    next.progressPercent = 8;
    next.progressMessage = 'Iniciando descarga...';
    this.updateLockedPlaceholderProgress(next);
    this.notify();

    try {
      const settings = await getSettings();
      const packagingMode: MangaPackagingMode =
        next.packagingMode || settings.mangaPackagingMode || 'per-chapter';
      const filterAds = settings.filterAdPages !== false;
      const optimization: ImageOptimizationMode = settings.imageOptimization || 'balanced';

      const isManga =
        next.item.category === 'manga' ||
        next.item.category === 'manhwa' ||
        next.item.category === 'romance';

      let officialCoverUrl: string | null = next.item.coverUrl || null;
      if (!officialCoverUrl) {
        try {
          officialCoverUrl = await fetchOfficialCoverUrl(
            next.item.title,
            next.item.author,
            next.item.category
          );
        } catch {}
      }

      if (this.isCancelledMap.get(next.id)) throw new Error('Descarga cancelada');

      const existingBooks = await getAllBooks();

      if (isManga && next.selectedChapters && next.selectedChapters.length > 0) {
        if (packagingMode === 'per-chapter') {
          await this.downloadChaptersIndividually(
            next,
            officialCoverUrl,
            existingBooks,
            filterAds,
            optimization
          );
        } else if (packagingMode === 'per-volume') {
          await this.downloadChaptersByVolume(
            next,
            officialCoverUrl,
            existingBooks,
            filterAds,
            optimization
          );
        } else {
          const existingSingle = existingBooks.find(
            (b: Book) =>
              !b.chapterNumber &&
              !b.isDownloading &&
              (b.title.trim().toLowerCase() === next.item.title.trim().toLowerCase() ||
                b.id === next.item.id)
          );
          if (existingSingle) {
            await downloadAndMergeNewEpisodes(existingSingle, next.selectedChapters, progress => {
              if (this.isCancelledMap.get(next.id)) return;
              next.progressPercent = Math.max(next.progressPercent, progress.percent);
              next.progressMessage = progress.message;
              next.completedChapters = progress.currentChapterIndex;
              this.notify();
            });
          } else {
            await this.downloadSingleConsolidatedArchive(
              next,
              officialCoverUrl,
              filterAds,
              optimization
            );
          }
        }
      } else {
        next.progressPercent = 35;
        next.progressMessage = 'Descargando archivo completo...';
        this.updateLockedPlaceholderProgress(next);
        this.notify();

        if (!next.item.createFile) {
          throw new Error('Este libro no tiene un archivo completo disponible para descarga directa.');
        }

        const file = await next.item.createFile((msg, pct) => {
          if (this.isCancelledMap.get(next.id)) return;
          next.progressMessage = msg;
          next.progressPercent = Math.max(next.progressPercent, pct);
          this.updateLockedPlaceholderProgress(next);
          this.notify();
        });

        if (this.isCancelledMap.get(next.id)) throw new Error('Descarga cancelada');

        next.progressPercent = 85;
        next.progressMessage = 'Guardando en tu biblioteca local...';
        this.updateLockedPlaceholderProgress(next);
        this.notify();

        await importBookFile(
          file,
          [
            next.item.category === 'libros' ? 'cat-books' : 'cat-manga',
            ...(next.item.category === 'romance' ? ['cat-romance'] : []),
          ],
          {
            title: next.item.title,
            author: next.item.author,
            description: next.item.description,
            coverUrl: officialCoverUrl || undefined,
            tags: next.item.tags,
            localFolder: next.item.category !== 'libros' ? next.item.title : undefined,
          }
        );

        // Remove locked placeholder once the complete file is saved
        if (next.placeholderBookId) {
          await deleteBook(next.placeholderBookId).catch(() => {});
        }
      }

      if (this.isCancelledMap.get(next.id)) throw new Error('Descarga cancelada');

      const savedMB = ((next.savedBytes || 0) / (1024 * 1024)).toFixed(1);
      const adsFiltered = next.filteredAdsCount || 0;
      const summaryExtras: string[] = [];
      if (adsFiltered > 0) summaryExtras.push(`${adsFiltered} anuncios filtrados`);
      if (Number(savedMB) >= 0.2) summaryExtras.push(`${savedMB} MB optimizados`);

      next.progressPercent = 100;
      next.status = 'completed';
      next.completedAt = Date.now();
      next.progressMessage =
        summaryExtras.length > 0
          ? `¡Completado! (${summaryExtras.join(' • ')})`
          : '¡Descarga completada al 100%!';

      this.saveToStorage();
      this.notify();
      this.notifyEvent('completed', next);

      if (this.onLibraryRefreshNeeded) {
        await this.onLibraryRefreshNeeded();
      }
    } catch (err: any) {
      console.error(`[DownloadQueue] Error downloading ${next.item.title}:`, err);
      if (next.placeholderBookId) {
        await deleteBook(next.placeholderBookId).catch(() => {});
      }
      next.status = 'error';
      next.error = err.message || 'Error en la descarga';
      next.progressMessage = `Error: ${next.error}`;
      this.saveToStorage();
      this.notify();
      this.notifyEvent('error', next);
      if (this.onLibraryRefreshNeeded) {
        await this.onLibraryRefreshNeeded();
      }
    } finally {
      this.isProcessing = false;
      this.notify();
      this.processNext();
    }
  }

  private getTargetCategories(item: CatalogItem): string[] {
    return [
      item.category === 'romance' ? 'cat-romance' : 'cat-manga',
      ...(item.category === 'romance' ? ['cat-manga'] : []),
    ];
  }

  private async downloadChapterToZip(
    queueItem: QueueItem,
    ch: ChapterInfo,
    zip: JSZip,
    chIdx: number,
    totalChapters: number,
    filterAds: boolean,
    optimization: ImageOptimizationMode,
    includeChapterPrefixInFilename: boolean
  ): Promise<number> {
    const pid = (ch.providerId || queueItem.item.providerId || 'mangadex') as ProviderId;
    const provider = getProvider(pid);

    const pageUrls = await provider.getPageUrls(
      {
        id: ch.id,
        providerId: pid,
        mangaId: ch.mangaId || queueItem.item.sourceId || '',
        chapter: ch.chapter,
        volume: ch.volume,
        title: ch.title,
        pages: ch.pages,
        url: ch.url,
        referer: ch.referer,
        language: ch.language || 'es',
      },
      true
    );

    let addedPages = 0;
    const CONCURRENCY = 3;
    for (let i = 0; i < pageUrls.length; i += CONCURRENCY) {
      if (this.isCancelledMap.get(queueItem.id)) throw new Error('Descarga cancelada');

      const chunk = pageUrls.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (pUrl, cIdx) => {
          const pIdx = i + cIdx;
          try {
            const rawBlob = await httpGetBlob(pUrl, {
              timeoutMs: 18000,
              headers: ch.referer ? { Referer: ch.referer } : undefined,
              promptOnChallenge: true,
              siteName: provider.name,
            });
            if (rawBlob && rawBlob.size > 500) {
              const processed = await processMangaPage(pUrl, rawBlob, pIdx, pageUrls.length, {
                filterAds,
                optimization,
              });
              if (processed.skip) {
                queueItem.filteredAdsCount = (queueItem.filteredAdsCount || 0) + 1;
                return;
              }
              if (processed.blob) {
                queueItem.savedBytes = (queueItem.savedBytes || 0) + processed.savedBytes;
                const paddedPage = String(pIdx + 1).padStart(3, '0');
                const paddedCh = String(Math.floor(ch.chapter)).padStart(4, '0');
                const entryName = includeChapterPrefixInFilename
                  ? `ch_${paddedCh}_p${paddedPage}.${processed.ext}`
                  : `p${paddedPage}.${processed.ext}`;
                zip.file(entryName, processed.blob);
                addedPages++;
              }
            }
          } catch (err) {
            console.warn(`[DownloadQueue] Failed page ${pIdx + 1} of ch ${ch.chapter}:`, err);
          }
        })
      );

      const subProgress = Math.min(1, (i + CONCURRENCY) / Math.max(1, pageUrls.length));
      const overallPct = Math.round(((chIdx + subProgress) / totalChapters) * 85) + 10;
      queueItem.progressPercent = Math.min(96, overallPct);
      queueItem.progressMessage = `Cap. ${ch.chapter}: pág. ${Math.min(pageUrls.length, i + CONCURRENCY)}/${pageUrls.length} (${provider.name})`;
      this.notify();

      if (i + CONCURRENCY < pageUrls.length) {
        await new Promise(r => setTimeout(r, 50));
      }
    }

    return addedPages;
  }

  private async downloadChaptersIndividually(
    queueItem: QueueItem,
    officialCoverUrl: string | null,
    existingBooks: Book[],
    filterAds: boolean,
    optimization: ImageOptimizationMode
  ) {
    const chapters = queueItem.selectedChapters || [];
    const totalChapters = chapters.length;
    const workTitle = queueItem.item.title;
    const safeWorkName = sanitizeFileName(workTitle);

    let coverDataUrl: string | undefined = officialCoverUrl || undefined;
    let coverBlob: Blob | null = null;
    if (officialCoverUrl) {
      try {
        coverBlob = await fetchCoverBlob(officialCoverUrl);
      } catch {}
    }

    for (let chIdx = 0; chIdx < totalChapters; chIdx++) {
      if (this.isCancelledMap.get(queueItem.id)) throw new Error('Descarga cancelada');

      const ch = chapters[chIdx];
      const alreadyOwned = existingBooks.some(
        b =>
          !b.isDownloading &&
          b.series?.trim().toLowerCase() === workTitle.trim().toLowerCase() &&
          b.chapterNumber === ch.chapter
      );
      if (alreadyOwned) {
        queueItem.completedChapters = chIdx + 1;
        queueItem.progressMessage = `Capítulo ${ch.chapter} ya descargado, omitiendo...`;
        queueItem.progressPercent = Math.round(((chIdx + 1) / totalChapters) * 90) + 8;
        this.notify();
        continue;
      }

      queueItem.progressMessage = `Preparando capítulo ${ch.chapter} (${chIdx + 1} de ${totalChapters})...`;
      queueItem.completedChapters = chIdx;
      this.notify();

      const zip = new JSZip();
      const added = await this.downloadChapterToZip(
        queueItem,
        ch,
        zip,
        chIdx,
        totalChapters,
        filterAds,
        optimization,
        false
      );

      if (added === 0) {
        console.warn(`[DownloadQueue] Chapter ${ch.chapter} produced 0 pages, skipping save.`);
        continue;
      }

      const paddedCh = Number.isInteger(ch.chapter)
        ? String(ch.chapter).padStart(3, '0')
        : String(ch.chapter).replace('.', '_');
      const fileName = `${safeWorkName} - Cap. ${paddedCh}.cbz`;
      const cbzBlob = await zip.generateAsync({ type: 'blob' });
      const file = new File([cbzBlob], fileName, { type: 'application/x-cbz' });

      const chapterTitle =
        ch.title && ch.title !== `Capítulo ${ch.chapter}`
          ? `Cap. ${ch.chapter} — ${ch.title}`
          : `${workTitle} • Cap. ${ch.chapter}`;

      await importBookFile(file, this.getTargetCategories(queueItem.item), {
        title: chapterTitle,
        author: queueItem.item.author,
        description: queueItem.item.description,
        coverUrl: coverDataUrl,
        tags: queueItem.item.tags,
        series: workTitle,
        seriesOrder: ch.chapter,
        chapterNumber: ch.chapter,
        localFolder: workTitle,
        providerId: ch.providerId || queueItem.item.providerId,
        sourceId: ch.mangaId || queueItem.item.sourceId,
      });

      queueItem.completedChapters = chIdx + 1;
      if (coverBlob && !coverDataUrl) {
        coverDataUrl = officialCoverUrl || undefined;
      }

      // Refresh library immediately on chapter 1 and periodically so user can read right away!
      if (this.onLibraryRefreshNeeded && (chIdx === 0 || (chIdx + 1) % 2 === 0 || chIdx === totalChapters - 1)) {
        await this.onLibraryRefreshNeeded();
      }
    }
  }

  private async downloadChaptersByVolume(
    queueItem: QueueItem,
    officialCoverUrl: string | null,
    existingBooks: Book[],
    filterAds: boolean,
    optimization: ImageOptimizationMode
  ) {
    const chapters = queueItem.selectedChapters || [];
    const workTitle = queueItem.item.title;
    const safeWorkName = sanitizeFileName(workTitle);

    const volumesMap = new Map<number, ChapterInfo[]>();
    chapters.forEach((ch, idx) => {
      const volNum = ch.volume && ch.volume > 0 ? Math.floor(ch.volume) : Math.floor(idx / 10) + 1;
      if (!volumesMap.has(volNum)) volumesMap.set(volNum, []);
      volumesMap.get(volNum)!.push(ch);
    });

    const sortedVols = Array.from(volumesMap.entries()).sort((a, b) => a[0] - b[0]);
    let processedCount = 0;
    const totalChapters = chapters.length;

    let coverBlob: Blob | null = null;
    if (officialCoverUrl) {
      try {
        coverBlob = await fetchCoverBlob(officialCoverUrl);
      } catch {}
    }

    for (const [volNum, volChapters] of sortedVols) {
      if (this.isCancelledMap.get(queueItem.id)) throw new Error('Descarga cancelada');

      const volTitle = `${workTitle} - Tomo ${volNum}`;
      const alreadyOwned = existingBooks.some(
        b => b.series?.trim().toLowerCase() === workTitle.trim().toLowerCase() && b.seriesOrder === volNum && !b.chapterNumber
      );
      if (alreadyOwned) {
        processedCount += volChapters.length;
        continue;
      }

      const zip = new JSZip();
      if (coverBlob) zip.file('000_portada.jpg', coverBlob);

      let volPages = 0;
      for (const ch of volChapters) {
        const added = await this.downloadChapterToZip(
          queueItem,
          ch,
          zip,
          processedCount,
          totalChapters,
          filterAds,
          optimization,
          true
        );
        volPages += added;
        processedCount++;
        queueItem.completedChapters = processedCount;
      }

      if (volPages === 0) continue;

      const paddedVol = String(volNum).padStart(2, '0');
      const cbzBlob = await zip.generateAsync({ type: 'blob' });
      const file = new File([cbzBlob], `${safeWorkName} - Tomo ${paddedVol}.cbz`, {
        type: 'application/x-cbz',
      });

      await importBookFile(file, this.getTargetCategories(queueItem.item), {
        title: volTitle,
        author: queueItem.item.author,
        description: queueItem.item.description,
        coverUrl: officialCoverUrl || undefined,
        tags: queueItem.item.tags,
        series: workTitle,
        seriesOrder: volNum,
        localFolder: workTitle,
        providerId: volChapters[0]?.providerId || queueItem.item.providerId,
        sourceId: volChapters[0]?.mangaId || queueItem.item.sourceId,
      });

      if (this.onLibraryRefreshNeeded) {
        await this.onLibraryRefreshNeeded();
      }
    }
  }

  private async downloadSingleConsolidatedArchive(
    queueItem: QueueItem,
    officialCoverUrl: string | null,
    filterAds: boolean,
    optimization: ImageOptimizationMode
  ) {
    const zip = new JSZip();
    const chapters = queueItem.selectedChapters || [];
    const totalChapters = chapters.length;
    const workTitle = queueItem.item.title;

    if (officialCoverUrl) {
      try {
        const coverBlob = await fetchCoverBlob(officialCoverUrl);
        if (coverBlob) {
          zip.file('000_portada.jpg', coverBlob);
        }
      } catch {}
    }

    for (let chIdx = 0; chIdx < totalChapters; chIdx++) {
      if (this.isCancelledMap.get(queueItem.id)) throw new Error('Descarga cancelada');
      const ch = chapters[chIdx];
      queueItem.completedChapters = chIdx;
      await this.downloadChapterToZip(
        queueItem,
        ch,
        zip,
        chIdx,
        totalChapters,
        filterAds,
        optimization,
        true
      );
      queueItem.completedChapters = chIdx + 1;
    }

    queueItem.progressPercent = 94;
    queueItem.progressMessage = 'Empaquetando archivo de lectura...';
    this.notify();

    const cbzBlob = await zip.generateAsync({ type: 'blob' });
    const file = new File([cbzBlob], `${sanitizeFileName(workTitle)}.cbz`, {
      type: 'application/x-cbz',
    });

    queueItem.progressPercent = 97;
    queueItem.progressMessage = 'Guardando en la biblioteca...';
    this.notify();

    await importBookFile(file, this.getTargetCategories(queueItem.item), {
      title: workTitle,
      author: queueItem.item.author,
      description: queueItem.item.description,
      coverUrl: officialCoverUrl || undefined,
      tags: queueItem.item.tags,
      localFolder: workTitle,
      providerId: chapters[0]?.providerId || queueItem.item.providerId,
      sourceId: chapters[0]?.mangaId || queueItem.item.sourceId,
    });
  }
}

export const downloadQueue = new DownloadQueueService();
