import JSZip from 'jszip';
import type { Book } from '../types';
import { getAllBooks, getBookFile, getSettings, saveBookFile, saveBook } from './storage';
import { isImageFile } from './parsers/mangaParser';
import { fetchOfficialCoverUrl, fetchCoverBlob } from './coverFetcher';
import { generateBookFile } from './catalog/generators';
import { httpGetBlob } from './httpClient';
import { findBestMangaDexManga, normalizeSearchTitle } from './mangaSearchService';
import { getProvider } from './providers/providerRegistry';
import type { ProviderId } from './providers/types';
import { processMangaPage } from './imageProcessor';

export interface ChapterInfo {
  id: string;
  chapter: number;
  title?: string;
  pages: number;
  providerId?: ProviderId;
  mangaId?: string;
  volume?: number;
  url?: string;
  referer?: string;
  scanlationGroup?: string;
  qualityScore?: number;
  language?: 'es' | 'en';
}

export interface MangaUpdateCheckResult {
  hasUpdates: boolean;
  mangaTitle: string;
  currentHighestChapter: number;
  totalAvailableChapters: number;
  newChapters: ChapterInfo[];
  message: string;
}

export interface UpdateDownloadProgress {
  currentChapterNum: number;
  currentChapterIndex: number;
  totalChaptersToDownload: number;
  currentPageIndex: number;
  totalPagesInChapter: number;
  percent: number;
  message: string;
}

// 1. Detect highest chapter number inside a local CBZ file or series folder
export async function getLocalHighestChapter(book: Book): Promise<number> {
  let highestChapter = book.chapterNumber || 0;

  if (book.series) {
    try {
      const all = await getAllBooks();
      for (const sibling of all) {
        if (sibling.series?.trim().toLowerCase() === book.series.trim().toLowerCase()) {
          if (sibling.chapterNumber && sibling.chapterNumber > highestChapter) {
            highestChapter = sibling.chapterNumber;
          }
          if (sibling.seriesOrder && sibling.seriesOrder > highestChapter) {
            highestChapter = sibling.seriesOrder;
          }
        }
      }
    } catch {}
  }

  try {
    const buffer = await getBookFile(book.fileStorageKey, {
      id: book.id,
      fileName: book.fileName,
      nativePath: book.nativePath,
      localFolder: book.localFolder,
    });
    if (!buffer) return highestChapter;

    const zip = await JSZip.loadAsync(buffer);

    zip.forEach((path) => {
      const match = path.match(/(?:ch|cap|chapter)[_ -]?0*(\d+(?:\.\d+)?)/i);
      if (match) {
        const num = parseFloat(match[1]);
        if (!isNaN(num) && num > highestChapter) {
          highestChapter = num;
        }
      }
    });

    return highestChapter;
  } catch (err) {
    console.warn('[MangaUpdate] Error reading local chapters:', err);
    return highestChapter;
  }
}

// 2. Check configured provider (or MangaDex) for newly available chapters in Spanish
export async function checkForNewEpisodes(book: Book): Promise<MangaUpdateCheckResult> {
  const seriesTitle = book.series || book.title.replace(/\s*-\s*Cap\.\s*\d+.*$/i, '').trim();
  const cleanTitle = normalizeSearchTitle(seriesTitle);

  try {
    const settings = await getSettings();
    const lang = settings.preferredLanguage || 'es';
    const localHighest = await getLocalHighestChapter(book);

    // If book came from a specific provider (Olympus / M440 / MangaDex), query that provider directly
    if (book.providerId && book.sourceId) {
      const pid = book.providerId as ProviderId;
      const provider = getProvider(pid);
      const provChapters = await provider.getChapters(
        {
          id: book.sourceId,
          providerId: pid,
          providerName: provider.name,
          title: seriesTitle,
          category: 'manga',
        },
        lang,
        true
      );

      const newChapters: ChapterInfo[] = provChapters
        .filter(c => c.chapter > localHighest)
        .map(c => ({
          id: c.id,
          chapter: c.chapter,
          title: c.title,
          pages: c.pages,
          providerId: c.providerId,
          mangaId: c.mangaId,
          volume: c.volume,
          url: c.url,
          referer: c.referer,
          scanlationGroup: c.scanlationGroup,
          qualityScore: c.qualityScore,
          language: c.language,
        }));

      const hasUpdates = newChapters.length > 0;
      return {
        hasUpdates,
        mangaTitle: cleanTitle,
        currentHighestChapter: localHighest,
        totalAvailableChapters: provChapters.length,
        newChapters,
        message: hasUpdates
          ? `¡Se encontraron ${newChapters.length} episodios nuevos en ${provider.name}!`
          : `Tu manga ya está al día en ${provider.name}. Tienes hasta el capítulo ${localHighest}.`,
      };
    }

    const match = await findBestMangaDexManga(seriesTitle, { maxChaptersToFetch: 500 });

    if (!match || match.chapters.length === 0) {
      const isComic =
        book.categoryIds?.includes('cat-comics') ||
        /comic|dc|marvel|batman|superman|spiderman|watchmen/i.test(book.title);
      return {
        hasUpdates: false,
        mangaTitle: cleanTitle,
        currentHighestChapter: localHighest || 1,
        totalAvailableChapters: localHighest || 1,
        newChapters: [],
        message: isComic
          ? `«${seriesTitle}» es un cómic occidental no alojado en MangaDex (servidor de manga y manhwa).`
          : `«${seriesTitle}» no cuenta con episodios traducidos al español en MangaDex.`,
      };
    }

    // Group and de-duplicate unique chapters
    const uniqueChapters = new Map<number, ChapterInfo>();
    for (const ch of match.chapters) {
      const chNum = parseFloat(ch.attributes.chapter);
      if (!isNaN(chNum)) {
        const pages = ch.attributes.pages || 0;
        if (!uniqueChapters.has(chNum) || pages > (uniqueChapters.get(chNum)?.pages || 0)) {
          uniqueChapters.set(chNum, {
            id: ch.id,
            chapter: chNum,
            title: ch.attributes.title || `Capítulo ${chNum}`,
            pages,
            providerId: 'mangadex',
            mangaId: match.mangaId,
            language: match.language,
          });
        }
      }
    }

    const sortedChapterNums = Array.from(uniqueChapters.keys()).sort((a, b) => a - b);

    // Filter chapters strictly greater than local highest chapter
    const newChapters = sortedChapterNums
      .filter(n => n > localHighest)
      .map(n => uniqueChapters.get(n)!);

    const hasUpdates = newChapters.length > 0;
    const message = hasUpdates
      ? `¡Se encontraron ${newChapters.length} episodios nuevos listos para descargar!`
      : `Tu manga ya está al día. Tienes hasta el capítulo ${localHighest}.`;

    return {
      hasUpdates,
      mangaTitle: cleanTitle,
      currentHighestChapter: localHighest,
      totalAvailableChapters: sortedChapterNums.length,
      newChapters,
      message,
    };
  } catch (err: any) {
    console.warn('[MangaUpdate] Check error:', err);
    return {
      hasUpdates: false,
      mangaTitle: cleanTitle,
      currentHighestChapter: 1,
      totalAvailableChapters: 0,
      newChapters: [],
      message: err.message || 'Error de conexión al buscar episodios.',
    };
  }
}

// 3. Download and merge new episodes into the existing CBZ archive
export async function downloadAndMergeNewEpisodes(
  book: Book,
  newChapters: ChapterInfo[],
  onProgress?: (p: UpdateDownloadProgress) => void
): Promise<{ updatedBook: Book; addedPages: number }> {
  const settings = await getSettings();
  const filterAds = settings.filterAdPages !== false;
  const optimization = settings.imageOptimization || 'balanced';
  const workFolder = book.localFolder || book.series || book.title;

  const buffer = await getBookFile(book.fileStorageKey, {
    id: book.id,
    fileName: book.fileName,
    nativePath: book.nativePath,
    localFolder: book.localFolder,
  });
  if (!buffer) {
    throw new Error('No se pudo cargar el archivo local del manga para actualizar.');
  }

  const zip = await JSZip.loadAsync(buffer);

  // Remove old mock dummy SVG pages if present
  const dummyFilesToRemove: string[] = [];
  zip.forEach(path => {
    const lower = path.toLowerCase();
    if (
      lower === '000_portada.svg' ||
      lower === '001_portadilla.svg' ||
      lower.startsWith('page_0') ||
      lower.includes('panel')
    ) {
      dummyFilesToRemove.push(path);
    }
  });
  dummyFilesToRemove.forEach(p => zip.remove(p));

  // Check and update official cover
  let officialCoverUrl = book.coverUrl;
  try {
    const realCover = await fetchOfficialCoverUrl(book.title, book.author, 'manga');
    if (realCover) {
      officialCoverUrl = realCover;
      const cBlob = await fetchCoverBlob(realCover);
      if (cBlob) {
        zip.file('000_portada.jpg', cBlob);
      }
    }
  } catch {}

  let totalAddedPages = 0;
  const totalChaptersToDownload = newChapters.length;

  for (let chIdx = 0; chIdx < newChapters.length; chIdx++) {
    const ch = newChapters[chIdx];
    const chNum = ch.chapter;
    const pid = (ch.providerId || book.providerId || 'mangadex') as ProviderId;
    const provider = getProvider(pid);

    onProgress?.({
      currentChapterNum: chNum,
      currentChapterIndex: chIdx + 1,
      totalChaptersToDownload,
      currentPageIndex: 0,
      totalPagesInChapter: ch.pages,
      percent: Math.round((chIdx / totalChaptersToDownload) * 100),
      message: `Conectando con episodio ${chNum} (${chIdx + 1} de ${totalChaptersToDownload})...`,
    });

    try {
      const pageUrls = await provider.getPageUrls(
        {
          id: ch.id,
          providerId: pid,
          mangaId: ch.mangaId || book.sourceId || '',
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

      // Download chapter pages in concurrent batches of 3
      const CONCURRENCY = 3;
      for (let i = 0; i < pageUrls.length; i += CONCURRENCY) {
        const chunk = pageUrls.slice(i, i + CONCURRENCY);
        await Promise.all(
          chunk.map(async (pageUrl, cIdx) => {
            const pIdx = i + cIdx;
            try {
              const rawBlob = await httpGetBlob(pageUrl, {
                timeoutMs: 18000,
                headers: ch.referer ? { Referer: ch.referer } : undefined,
                promptOnChallenge: true,
                siteName: provider.name,
              });
              if (rawBlob && rawBlob.size > 500) {
                const processed = await processMangaPage(pageUrl, rawBlob, pIdx, pageUrls.length, {
                  filterAds,
                  optimization,
                });
                if (!processed.skip && processed.blob) {
                  const paddedCh = String(Math.floor(chNum)).padStart(4, '0');
                  const paddedPage = String(pIdx + 1).padStart(3, '0');
                  const entryName = `ch_${paddedCh}_p${paddedPage}.${processed.ext}`;
                  zip.file(entryName, processed.blob);
                  totalAddedPages++;
                }
              }
            } catch (pageErr) {
              console.warn(`[MangaUpdate] Failed page ${pIdx + 1} of ch ${chNum}:`, pageErr);
            }
          })
        );

        const chapterProgress = Math.min(1, (i + CONCURRENCY) / Math.max(1, pageUrls.length));
        const overallPercent = Math.round(
          ((chIdx + chapterProgress) / totalChaptersToDownload) * 100
        );

        onProgress?.({
          currentChapterNum: chNum,
          currentChapterIndex: chIdx + 1,
          totalChaptersToDownload,
          currentPageIndex: Math.min(pageUrls.length, i + CONCURRENCY),
          totalPagesInChapter: pageUrls.length,
          percent: overallPercent,
          message: `Descargando episodio ${chNum}: pág. ${Math.min(pageUrls.length, i + CONCURRENCY)} de ${pageUrls.length} (${overallPercent}%)...`,
        });

        // Respectful pacing
        if (i + CONCURRENCY < pageUrls.length) {
          await new Promise(r => setTimeout(r, 60));
        }
      }

      // Incremental progressive save every 2 chapters to guarantee zero data loss
      if ((chIdx + 1) % 2 === 0 || chIdx === totalChaptersToDownload - 1) {
        try {
          const incrementalBlob = await zip.generateAsync({ type: 'blob' });
          let countPages = 0;
          zip.forEach((path, entry) => {
            if (!entry.dir && isImageFile(path)) countPages++;
          });
          await saveBookFile(book.id, book.fileName, incrementalBlob, workFolder);
          const progressiveBook: Book = {
            ...book,
            coverUrl: officialCoverUrl || book.coverUrl,
            totalPages: Math.max(1, countPages),
            fileSize: incrementalBlob.size,
          };
          await saveBook(progressiveBook);
        } catch (saveErr) {
          console.warn('[MangaUpdate] Incremental commit skipped:', saveErr);
        }
      }
    } catch (e) {
      console.warn(`[MangaUpdate] Error downloading chapter ${chNum}:`, e);
    }
  }

  // Generate updated CBZ
  onProgress?.({
    currentChapterNum: 0,
    currentChapterIndex: totalChaptersToDownload,
    totalChaptersToDownload,
    currentPageIndex: 0,
    totalPagesInChapter: 0,
    percent: 98,
    message: 'Consolidando archivo y guardando en almacenamiento local...',
  });

  const updatedBlob = await zip.generateAsync({ type: 'blob' });

  // Count total pages in zip
  let newTotalPages = 0;
  zip.forEach((path, entry) => {
    if (!entry.dir && isImageFile(path)) {
      newTotalPages++;
    }
  });

  // Save updated file in IndexedDB / Filesystem
  await saveBookFile(book.id, book.fileName, updatedBlob, workFolder);

  // Update book metadata with real official cover
  const updatedBook: Book = {
    ...book,
    coverUrl: officialCoverUrl || book.coverUrl,
    totalPages: Math.max(1, newTotalPages),
    fileSize: updatedBlob.size,
  };

  await saveBook(updatedBook);

  onProgress?.({
    currentChapterNum: 0,
    currentChapterIndex: totalChaptersToDownload,
    totalChaptersToDownload,
    currentPageIndex: 0,
    totalPagesInChapter: 0,
    percent: 100,
    message: `¡Actualización completada! Se añadieron ${totalAddedPages} páginas nuevas.`,
  });

  return { updatedBook, addedPages: totalAddedPages };
}

// 4. Download ALL available episodes in full (Works for both Mangas and Books!)
export async function downloadAllAvailableEpisodes(
  book: Book,
  onProgress?: (p: UpdateDownloadProgress) => void
): Promise<{ updatedBook: Book; totalPages: number }> {
  const isManga =
    book.format === 'cbz' ||
    book.format === 'cbr' ||
    book.format === 'zip' ||
    (book.categoryIds && book.categoryIds.includes('cat-manga'));

  // A. For Books (EPUB / TXT): Rebuild using full Project Gutenberg edition and real official cover
  if (!isManga) {
    onProgress?.({
      currentChapterNum: 1,
      currentChapterIndex: 1,
      totalChaptersToDownload: 1,
      currentPageIndex: 0,
      totalPagesInChapter: 0,
      percent: 20,
      message: 'Descargando texto íntegro y portada oficial del libro...',
    });

    const officialCoverUrl = await fetchOfficialCoverUrl(book.title, book.author, 'libros');
    const fullEpub = await generateBookFile(book.title, book.author || 'Autor');

    const buffer = await fullEpub.arrayBuffer();
    await saveBookFile(book.id, fullEpub.name, buffer);

    const updatedBook: Book = {
      ...book,
      coverUrl: officialCoverUrl || book.coverUrl,
      fileSize: buffer.byteLength,
      totalPages: Math.max(book.totalPages, 120),
    };
    await saveBook(updatedBook);

    onProgress?.({
      currentChapterNum: 1,
      currentChapterIndex: 1,
      totalChaptersToDownload: 1,
      currentPageIndex: 0,
      totalPagesInChapter: 0,
      percent: 100,
      message: '¡Libro completo actualizado con éxito!',
    });

    return { updatedBook, totalPages: updatedBook.totalPages };
  }

  // B. For Manga / Comics / Webtoons: Download all hosted chapters from MangaDex
  onProgress?.({
    currentChapterNum: 1,
    currentChapterIndex: 1,
    totalChaptersToDownload: 1,
    currentPageIndex: 0,
    totalPagesInChapter: 0,
    percent: 10,
    message: 'Buscando obra oficial en MangaDex...',
  });

  const match = await findBestMangaDexManga(book.title, { maxChaptersToFetch: 1000 });

  if (!match || match.chapters.length === 0) {
    // If not found in MangaDex or no Spanish/English chapters available:
    // Ensure the book's cover is updated to the real official cover if it was a placeholder
    let officialCoverUrl = book.coverUrl;
    try {
      const realCover = await fetchOfficialCoverUrl(book.title, book.author, 'manga');
      if (realCover) {
        officialCoverUrl = realCover;
      }
    } catch {}

    const updatedBook: Book = {
      ...book,
      coverUrl: officialCoverUrl || book.coverUrl,
    };
    await saveBook(updatedBook);

    const isComic =
      book.categoryIds?.includes('cat-comics') ||
      /comic|dc|marvel|batman|superman|spiderman|watchmen/i.test(book.title);
    onProgress?.({
      currentChapterNum: 1,
      currentChapterIndex: 1,
      totalChaptersToDownload: 1,
      currentPageIndex: 1,
      totalPagesInChapter: 1,
      percent: 100,
      message: isComic
        ? `«${book.title}» es un cómic occidental no alojado en MangaDex (servidor de manga y manhwa).`
        : `«${book.title}» no cuenta con episodios en español disponibles en MangaDex.`,
    });

    return { updatedBook, totalPages: updatedBook.totalPages };
  }

  const uniqueChapters = new Map<number, ChapterInfo>();
  for (const ch of match.chapters) {
    const chNum = parseFloat(ch.attributes.chapter);
    if (!isNaN(chNum)) {
      const pages = ch.attributes.pages || 0;
      if (!uniqueChapters.has(chNum) || pages > (uniqueChapters.get(chNum)?.pages || 0)) {
        uniqueChapters.set(chNum, {
          id: ch.id,
          chapter: chNum,
          title: ch.attributes.title || `Capítulo ${chNum}`,
          pages,
        });
      }
    }
  }

  const allChapters = Array.from(uniqueChapters.values()).sort((a, b) => a.chapter - b.chapter);
  if (allChapters.length === 0) {
    const isComic =
      book.categoryIds?.includes('cat-comics') ||
      /comic|dc|marvel|batman|superman|spiderman|watchmen/i.test(book.title);
    onProgress?.({
      currentChapterNum: 1,
      currentChapterIndex: 1,
      totalChaptersToDownload: 1,
      currentPageIndex: 1,
      totalPagesInChapter: 1,
      percent: 100,
      message: isComic
        ? `«${book.title}» es un cómic occidental no alojado en MangaDex (servidor de manga y manhwa).`
        : `«${book.title}» no cuenta con episodios en español disponibles en MangaDex.`,
    });
    return { updatedBook: book, totalPages: book.totalPages };
  }

  const localHighest = await getLocalHighestChapter(book);
  const pendingChapters = allChapters.filter(ch => ch.chapter > localHighest);
  const chaptersToDownload = pendingChapters.length > 0 ? pendingChapters : allChapters;

  const { updatedBook, addedPages } = await downloadAndMergeNewEpisodes(book, chaptersToDownload, onProgress);
  return { updatedBook, totalPages: addedPages };
}

// ==========================================
// 5. Background New-Episode Alert Cache & Auto-Checker
// ==========================================
export interface PendingSeriesUpdate {
  seriesKey: string;
  seriesTitle: string;
  newChapters: ChapterInfo[];
  checkedAt: number;
  providerId?: ProviderId;
  sourceId?: string;
}

const PENDING_UPDATES_STORAGE_KEY = 'reader_pending_new_episodes_v1';
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours per work
const pendingUpdateListeners = new Set<(map: Record<string, PendingSeriesUpdate>) => void>();

export function getPendingEpisodeUpdates(): Record<string, PendingSeriesUpdate> {
  try {
    const raw = localStorage.getItem(PENDING_UPDATES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePendingEpisodeUpdates(map: Record<string, PendingSeriesUpdate>) {
  try {
    localStorage.setItem(PENDING_UPDATES_STORAGE_KEY, JSON.stringify(map));
  } catch {}
  pendingUpdateListeners.forEach(cb => {
    try {
      cb(map);
    } catch {}
  });
}

export function subscribePendingUpdates(
  cb: (map: Record<string, PendingSeriesUpdate>) => void
): () => void {
  pendingUpdateListeners.add(cb);
  cb(getPendingEpisodeUpdates());
  return () => pendingUpdateListeners.delete(cb);
}

export function clearPendingUpdatesForSeries(seriesTitle: string) {
  const key = seriesTitle.trim().toLowerCase();
  const current = getPendingEpisodeUpdates();
  if (current[key]) {
    const next = { ...current };
    delete next[key];
    savePendingEpisodeUpdates(next);
  }
}

let isBackgroundChecking = false;

export async function checkLibraryUpdatesInBackground(books: Book[], force = false): Promise<void> {
  if (isBackgroundChecking || !books || books.length === 0) return;
  isBackgroundChecking = true;

  try {
    const currentMap = { ...getPendingEpisodeUpdates() };
    const now = Date.now();

    // Group manga/comic works by series/title
    const representatives = new Map<string, Book>();
    for (const b of books) {
      if (b.isDownloading) continue;
      const isManga =
        b.format === 'cbz' ||
        b.format === 'cbr' ||
        b.format === 'zip' ||
        b.categoryIds?.includes('cat-manga');
      if (!isManga) continue;

      const seriesTitle = (b.series || b.title.replace(/\s*-\s*Cap\.\s*\d+.*$/i, '')).trim();
      const key = seriesTitle.toLowerCase();
      if (!key) continue;

      const prev = representatives.get(key);
      if (!prev || (b.chapterNumber || 0) > (prev.chapterNumber || 0) || (b.providerId && !prev.providerId)) {
        representatives.set(key, b);
      }
    }

    let checkedCount = 0;
    for (const [key, rep] of representatives.entries()) {
      const existing = currentMap[key];
      if (!force && existing && now - existing.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
        continue;
      }

      if (checkedCount >= (force ? 15 : 6)) break;
      checkedCount++;

      try {
        const res = await checkForNewEpisodes(rep);
        const seriesTitle = (rep.series || rep.title.replace(/\s*-\s*Cap\.\s*\d+.*$/i, '')).trim();
        if (res.hasUpdates && res.newChapters.length > 0) {
          currentMap[key] = {
            seriesKey: key,
            seriesTitle,
            newChapters: res.newChapters,
            checkedAt: Date.now(),
            providerId: (res.newChapters[0]?.providerId || rep.providerId) as ProviderId | undefined,
            sourceId: res.newChapters[0]?.mangaId || rep.sourceId,
          };
        } else {
          currentMap[key] = {
            seriesKey: key,
            seriesTitle,
            newChapters: [],
            checkedAt: Date.now(),
            providerId: rep.providerId as ProviderId | undefined,
            sourceId: rep.sourceId,
          };
        }
        savePendingEpisodeUpdates({ ...currentMap });
      } catch {}

      await new Promise(r => setTimeout(r, 400));
    }
  } finally {
    isBackgroundChecking = false;
  }
}
