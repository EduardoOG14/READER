import JSZip from 'jszip';
import { SPANISH_CATALOG, type CatalogItem } from './catalogData';
import { importBookFile } from './bookImporter';
import { subscribeDownloadProgress } from './catalog/generators';
import { fetchOfficialCoverUrl, fetchCoverBlob } from './coverFetcher';
import { getAllBooks, getSettings, sanitizeFileName } from './storage';
import { downloadAndMergeNewEpisodes, type ChapterInfo } from './mangaUpdateService';
import { httpGetBlob } from './httpClient';
import { getProvider } from './providers/providerRegistry';
import type { ProviderId } from './providers/types';
import { processMangaPage } from './imageProcessor';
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

  constructor() {
    this.loadFromStorage();

    subscribeDownloadProgress((_title, message, percent) => {
      const active = this.queue.find(q => q.status === 'downloading');
      if (active && (!active.selectedChapters || active.selectedChapters.length === 0)) {
        active.progressMessage = message;
        active.progressPercent = Math.max(active.progressPercent, percent);
        this.saveToStorage();
        this.notify();
      }
    });

    // Auto-resume pending downloads from storage after a short delay
    setTimeout(() => {
      if (this.queue.some(q => q.status === 'pending')) {
        this.processNext();
      }
    }, 600);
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
        const gutId = q.item?.id?.startsWith('cat-gut-')
          ? parseInt(q.item.id.replace('cat-gut-', ''), 10)
          : null;

        const restoredItem: CatalogItem = {
          ...q.item,
          createFile:
            catItem?.createFile ||
            (gutId
              ? async onProgress => {
                  onProgress?.('Descargando libro íntegro (EPUB)...', 40);
                  const epubUrl = `https://www.gutenberg.org/ebooks/${gutId}.epub3.images`;
                  let blob: Blob | null = null;
                  try {
                    blob = await httpGetBlob(epubUrl, { timeoutMs: 30000 });
                  } catch {
                    const fallbackUrl = `https://www.gutenberg.org/ebooks/${gutId}.epub.noimages`;
                    blob = await httpGetBlob(fallbackUrl, { timeoutMs: 30000 });
                  }
                  if (!blob || blob.size < 1000) {
                    throw new Error('Error al descargar EPUB de Project Gutenberg.');
                  }
                  return new File([blob], `${q.item.title}.epub`, { type: 'application/epub+zip' });
                }
              : undefined),
        };

        const item: QueueItem = {
          ...q,
          item: restoredItem,
          status: q.status === 'downloading' ? 'pending' : q.status,
          progressMessage: q.status === 'downloading' ? 'Reanudando descarga...' : q.progressMessage,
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

    return {
      activeItem,
      pendingItems,
      completedItems,
      errorItems,
      items: [...this.queue],
      completedCount: completedItems.length,
      totalCount: this.queue.length,
      isProcessing: this.isProcessing,
      lastCompletedItem: completedItems[0]?.item,
    };
  }

  public isItemQueued(itemId: string): boolean {
    return this.queue.some(
      q => q.item.id === itemId && (q.status === 'pending' || q.status === 'downloading')
    );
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
      progressPercent: 0,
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
    this.processNext();
    return id;
  }

  public cancel(id: string) {
    this.isCancelledMap.set(id, true);
    const item = this.queue.find(q => q.id === id);
    if (!item) return;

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
    this.processNext();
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

    const next = this.queue.find(q => q.status === 'pending');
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

      // 1. Resolve official cover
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
          // Single consolidated file
          const existingSingle = existingBooks.find(
            (b: Book) =>
              !b.chapterNumber &&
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
        // Standard Book or Default Introductory Volume
        next.progressPercent = 35;
        next.progressMessage = 'Generando archivo íntegro...';
        this.notify();

        if (!next.item.createFile) {
          throw new Error('No se encontró función de creación para esta obra.');
        }

        const file = await next.item.createFile((msg, pct) => {
          if (this.isCancelledMap.get(next.id)) return;
          next.progressMessage = msg;
          next.progressPercent = Math.max(next.progressPercent, pct);
          this.notify();
        });

        if (this.isCancelledMap.get(next.id)) throw new Error('Descarga cancelada');

        next.progressPercent = 85;
        next.progressMessage = 'Guardando en tu biblioteca local...';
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
          : '¡Descarga completada con éxito!';

      this.saveToStorage();
      this.notify();
      this.notifyEvent('completed', next);

      if (this.onLibraryRefreshNeeded) {
        await this.onLibraryRefreshNeeded();
      }
    } catch (err: any) {
      console.error(`[DownloadQueue] Error downloading ${next.item.title}:`, err);
      next.status = 'error';
      next.error = err.message || 'Error en la descarga';
      next.progressMessage = `Error: ${next.error}`;
      this.saveToStorage();
      this.notify();
      this.notifyEvent('error', next);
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

  /**
   * Packaging Mode 1 (Preferred): Individual CBZ per chapter, stored in its unique local work folder.
   */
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
      // Smart duplicate check (like manga-downloader --skip-existing)
      const alreadyOwned = existingBooks.some(
        b =>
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

      // Refresh library incrementally so user can read Chapter 1 right away!
      if (this.onLibraryRefreshNeeded && ((chIdx + 1) % 2 === 0 || chIdx === totalChapters - 1)) {
        await this.onLibraryRefreshNeeded();
      }
    }
  }

  /**
   * Packaging Mode 2: Grouped by Volume (10 chapters per volume if volume tag absent).
   */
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

  /**
   * Packaging Mode 3: Single consolidated CBZ file inside the work's local folder.
   */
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
