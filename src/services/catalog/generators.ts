import JSZip from 'jszip';
import type { ComicPanelData, BookChapterData } from './types';
import {
  fetchOfficialCoverUrl,
  fetchCoverBlob,
  createClassicBookCoverSvg,
  createMangaTankobonCoverSvg,
  normalizeSearchTitle,
} from '../coverFetcher';
import { httpGetJson, httpGetBlob } from '../httpClient';
import { createOptimizedThumbnail } from '../../utils/thumbnail';
import { findBestMangaDexManga } from '../mangaSearchService';

// ==========================================
// 1. Classical Book Cover Generator (Offline Fallback)
// ==========================================
export function createCoverSvg(
  title: string,
  author: string,
  _tag?: string,
  _fromColor?: string,
  _toColor?: string,
  accentColor = '#d4af37'
): string {
  return createClassicBookCoverSvg(title, author, accentColor);
}

// ==========================================
// 2. Manga/Comic Tankobon Cover Generator (Offline Fallback)
// ==========================================
export function createMangaCoverSvg(
  title: string,
  author: string,
  category: 'manga' | 'manhwa' | 'comics' | 'romance' = 'manga',
  _fromColor?: string,
  _toColor?: string,
  _accentColor?: string
): string {
  return createMangaTankobonCoverSvg(title, author, category as any);
}

// ==========================================
// 3. Manga Color Opening Portadilla Generator
// ==========================================
export function createMangaSplashPageSvg(
  title: string,
  author: string,
  category: 'manga' | 'manhwa' | 'comics' | 'romance' = 'manga',
  description?: string
): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeAuthor = author.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const categoryLabel = category === 'manhwa' ? 'WEBTOON' : category === 'romance' ? 'MANHWA ROMÁNTICO' : category === 'comics' ? 'CÓMIC' : 'MANGA';
  const quote = description
    ? description.slice(0, 160)
    : `Una obra cumbre de ${safeAuthor}, adaptada íntegramente al español para disfrutar en cualquier momento y lugar.`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350" viewBox="0 0 900 1350">
  <defs>
    <radialGradient id="splashAura" cx="50%" cy="40%" r="60%">
      <stop offset="0%" stop-color="#18181b"/>
      <stop offset="60%" stop-color="#09090b"/>
      <stop offset="100%" stop-color="#000000"/>
    </radialGradient>
    <pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="10" cy="10" r="1.5" fill="#f43f5e" fill-opacity="0.1"/>
    </pattern>
  </defs>

  <rect width="900" height="1350" fill="url(#splashAura)"/>
  <rect width="900" height="1350" fill="url(#dots)"/>

  <!-- Border Frame -->
  <rect x="35" y="35" width="830" height="1280" rx="12" fill="none" stroke="#27272a" stroke-width="2"/>

  <!-- Top Kanji Watermark -->
  <text x="450" y="160" fill="#ffffff" fill-opacity="0.04" font-size="140" font-family="sans-serif" font-weight="900" text-anchor="middle">第一章</text>

  <g transform="translate(100, 240)">
    <!-- Chapter Banner -->
    <rect x="150" y="0" width="400" height="38" rx="19" fill="#f43f5e"/>
    <text x="350" y="25" fill="#ffffff" font-size="14" font-family="system-ui, sans-serif" font-weight="bold" text-anchor="middle" letter-spacing="3">CAPÍTULO 1 • EL COMIENZO</text>

    <!-- Main Stylized Title -->
    <text x="350" y="120" fill="#ffffff" font-size="48" font-family="system-ui, -apple-system, sans-serif" font-weight="900" text-anchor="middle" letter-spacing="2">${safeTitle.toUpperCase()}</text>
    <text x="350" y="165" fill="#a1a1aa" font-size="20" font-family="serif" font-style="italic" text-anchor="middle">Guion y Dibujo: ${safeAuthor}</text>

    <line x1="80" y1="220" x2="620" y2="220" stroke="#f43f5e" stroke-width="2" stroke-opacity="0.6"/>

    <!-- Opening Synopsis Box -->
    <rect x="40" y="270" width="620" height="260" rx="16" fill="#0c0d12" stroke="#27272a" stroke-width="1.5"/>
    <text x="70" y="340" fill="#f8fafc" font-size="19" font-family="'Georgia', serif" font-style="italic">«${quote.slice(0, 55)}</text>
    <text x="70" y="380" fill="#f8fafc" font-size="19" font-family="'Georgia', serif" font-style="italic">${quote.slice(55, 110)}</text>
    <text x="70" y="420" fill="#f8fafc" font-size="19" font-family="'Georgia', serif" font-style="italic">${quote.slice(110, 160)}...»</text>
    
    <text x="70" y="490" fill="#71717a" font-size="13" font-family="sans-serif">Edición íntegra en castellano • Colección READER</text>
  </g>

  <!-- Bottom Page indicator -->
  <text x="450" y="1270" fill="#52525b" font-size="13" font-family="sans-serif" text-anchor="middle">Página de Apertura • READER ${categoryLabel}</text>
</svg>`;
}

// ==========================================
// 4. Authentic Manga Story Page Generator
// ==========================================
export function createMangaStoryPageSvg(
  title: string,
  author: string,
  pageNum: number,
  totalPages: number,
  chapterTitle: string,
  sceneName: string,
  dialogue: string,
  narrativeText: string,
  category: 'manga' | 'manhwa' | 'comics' | 'romance' = 'manga'
): string {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeAuthor = author.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeScene = sceneName.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeChap = chapterTitle.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeDia = dialogue.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const safeNar = narrativeText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const catShort = category === 'manhwa' ? 'Webtoon' : category === 'romance' ? 'Romance' : category === 'comics' ? 'Cómic' : 'Manga';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350" viewBox="0 0 900 1350">
  <defs>
    <pattern id="halftone_${pageNum}" width="8" height="8" patternUnits="userSpaceOnUse">
      <circle cx="4" cy="4" r="1" fill="#71717a" fill-opacity="0.25"/>
    </pattern>
    <linearGradient id="panelGrad_${pageNum}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#f4f4f5"/>
    </linearGradient>
  </defs>

  <!-- Traditional Manga Outer Margin -->
  <rect width="900" height="1350" fill="#09090b"/>

  <!-- PANEL 1: Top Wide Cinematic Establishing Shot -->
  <g transform="translate(35, 35)">
    <rect width="830" height="420" fill="url(#panelGrad_${pageNum})" stroke="#27272a" stroke-width="3"/>
    <rect x="0" y="0" width="830" height="420" fill="url(#halftone_${pageNum})"/>

    <!-- Narrative Box -->
    <rect x="25" y="25" width="520" height="85" rx="6" fill="#09090b" fill-opacity="0.92" stroke="#3f3f46" stroke-width="1"/>
    <text x="45" y="58" fill="#f4f4f5" font-size="16" font-family="'Georgia', serif" font-style="italic">«${safeNar.slice(0, 52)}...»</text>
    <text x="45" y="88" fill="#a1a1aa" font-size="12" font-family="sans-serif">${safeChap} • ${safeScene}</text>

    <!-- Visual Dynamic Lines -->
    <path d="M 0 0 L 830 420 M 150 0 L 830 300" stroke="#000000" stroke-opacity="0.06" stroke-width="2"/>
  </g>

  <!-- PANEL 2: Bottom-Left Dynamic Action Shot -->
  <g transform="translate(35, 475)">
    <rect width="400" height="780" fill="#ffffff" stroke="#27272a" stroke-width="3"/>
    <rect width="400" height="780" fill="url(#halftone_${pageNum})"/>

    <!-- Speech Balloon -->
    <rect x="30" y="440" width="340" height="180" rx="24" fill="#ffffff" stroke="#09090b" stroke-width="3"/>
    <polygon points="120,620 145,620 110,660" fill="#ffffff" stroke="#09090b" stroke-width="3"/>
    <polygon points="121,616 144,616 111,656" fill="#ffffff"/>
    
    <text x="55" y="495" fill="#09090b" font-size="19" font-family="system-ui, sans-serif" font-weight="bold">${safeDia.slice(0, 24)}</text>
    ${safeDia.length > 24 ? `<text x="55" y="530" fill="#18181b" font-size="17" font-family="system-ui, sans-serif" font-weight="600">${safeDia.slice(24, 60)}</text>` : ''}
    ${safeDia.length > 60 ? `<text x="55" y="565" fill="#27272a" font-size="15" font-family="system-ui, sans-serif">${safeDia.slice(60, 100)}</text>` : ''}
  </g>

  <!-- PANEL 3: Bottom-Right Climax / Narrative Resolution Shot -->
  <g transform="translate(455, 475)">
    <rect width="410" height="780" fill="#09090b" stroke="#27272a" stroke-width="3"/>
    
    <!-- Energy Speed Lines -->
    <path d="M 30 700 L 380 80" stroke="#f43f5e" stroke-width="4" stroke-linecap="round"/>
    <line x1="40" y1="710" x2="390" y2="90" stroke="#ffffff" stroke-width="1.5" stroke-opacity="0.4"/>

    <!-- Narrative Monologue Box -->
    <rect x="30" y="500" width="350" height="200" rx="8" fill="#18181b" stroke="#3f3f46" stroke-width="1.5"/>
    <text x="50" y="550" fill="#f4f4f5" font-size="17" font-family="'Georgia', serif" font-style="italic">«En este mundo, cada paso</text>
    <text x="50" y="585" fill="#f4f4f5" font-size="17" font-family="'Georgia', serif" font-style="italic">determina tu destino.»</text>
    <text x="50" y="630" fill="#f43f5e" font-size="14" font-family="sans-serif" font-weight="bold">¡La determinación no vacilará jamás!</text>
  </g>

  <!-- Footer Pagination -->
  <rect x="35" y="1285" width="830" height="40" fill="#09090b"/>
  <text x="450" y="1312" fill="#71717a" font-size="13" font-family="system-ui, monospace" text-anchor="middle">${safeTitle} • ${safeAuthor} • ${catShort} • Pág. ${pageNum} / ${totalPages}</text>
</svg>`;
}

// ==========================================
// 5. Download Progress Notification System
// ==========================================
type DownloadProgressListener = (title: string, message: string, percent: number) => void;
const downloadProgressListeners = new Set<DownloadProgressListener>();

export function subscribeDownloadProgress(listener: DownloadProgressListener): () => void {
  downloadProgressListeners.add(listener);
  return () => downloadProgressListeners.delete(listener);
}

export function notifyDownloadProgress(title: string, message: string, percent: number) {
  downloadProgressListeners.forEach(listener => {
    try {
      listener(title, message, percent);
    } catch {}
  });
}

// ==========================================
// 6. MangaDex Online Fetcher (Real Covers & Hosted Scans)
// ==========================================
export async function fetchMangaDexOnlineData(
  title: string,
  author?: string,
  category: 'manga' | 'manhwa' | 'comics' | 'romance' = 'manga'
): Promise<{
  coverBlob?: Blob;
  coverUrl?: string;
  pages?: { name: string; blob: Blob }[];
}> {
  try {
    const cleanTitle = normalizeSearchTitle(title);
    notifyDownloadProgress(title, 'Buscando obra oficial y portada...', 10);

    // 1. Fetch official real cover (MangaDex -> OpenLibrary -> Google Books)
    let coverBlob: Blob | undefined;
    let coverUrl: string | undefined;

    const realCoverUrl = await fetchOfficialCoverUrl(cleanTitle, author, category);
    if (realCoverUrl) {
      coverUrl = realCoverUrl;
      const blob = await fetchCoverBlob(realCoverUrl);
      if (blob) {
        coverBlob = blob;
      }
    }

    notifyDownloadProgress(title, 'Consultando episodios disponibles...', 25);

    // 2. Query MangaDex for hosted scanlation chapters (strictly ES or EN, never unknown languages)
    let pages: { name: string; blob: Blob }[] = [];
    try {
      const match = await findBestMangaDexManga(cleanTitle, { maxChaptersToFetch: 20 });

      if (match?.manga?.id) {
        const manga = match.manga;
        // If coverBlob is not set yet, try MangaDex cover art
        if (!coverBlob) {
          const coverRel = manga.relationships?.find((r: any) => r.type === 'cover_art');
          if (coverRel?.attributes?.fileName) {
            const fn = coverRel.attributes.fileName;
            const thumb512Url = `https://uploads.mangadex.org/covers/${manga.id}/${fn}.512.jpg`;
            const fullUrl = `https://uploads.mangadex.org/covers/${manga.id}/${fn}`;
            const cBlob = (await fetchCoverBlob(thumb512Url)) || (await fetchCoverBlob(fullUrl));
            if (cBlob) {
              coverBlob = cBlob;
              try {
                const dataUrl = await createOptimizedThumbnail(cBlob, 600, 900, 0.88);
                if (dataUrl) coverUrl = dataUrl;
              } catch {}
            }
          }
        }

        const chaptersList = match.chapters || [];

        if (chaptersList.length > 0) {
          // Group and de-duplicate unique chapters by chapter number
          const uniqueChapters = new Map<number, { id: string; chapter: number; pages: number }>();
          for (const ch of chaptersList) {
            const chNum = parseFloat(ch.attributes.chapter);
            if (!isNaN(chNum)) {
              const numPages = ch.attributes.pages || 0;
              if (!uniqueChapters.has(chNum) || numPages > (uniqueChapters.get(chNum)?.pages || 0)) {
                uniqueChapters.set(chNum, {
                  id: ch.id,
                  chapter: chNum,
                  pages: numPages,
                });
              }
            }
          }

          const sortedChapters = Array.from(uniqueChapters.values()).sort((a, b) => a.chapter - b.chapter);
          // For catalog generation, download the first 2 chapters (~30-60 authentic scanned pages)
          // so initial import completes fast and reliably without hitting memory or timeout limits.
          // Remaining chapters can be downloaded via "Descargar TODO" / "Buscar nuevos episodios".
          const chaptersToDownload = sortedChapters.slice(0, 2);
          const totalChapters = chaptersToDownload.length;

          for (let chIdx = 0; chIdx < totalChapters; chIdx++) {
            const ch = chaptersToDownload[chIdx];
            const chNum = ch.chapter;
            const chapterBasePercent = 30 + Math.round((chIdx / totalChapters) * 60);

            notifyDownloadProgress(
              title,
              `Descargando episodio ${chNum} (${chIdx + 1} de ${totalChapters})...`,
              chapterBasePercent
            );

            try {
              const atHomeData = await httpGetJson(`https://api.mangadex.org/at-home/server/${ch.id}`, {
                timeoutMs: 12000,
              });
              const pageFiles: string[] = atHomeData?.chapter?.dataSaver || atHomeData?.chapter?.data || [];

              // Download in concurrent batches of 3 for fast, reliable fetching
              const CONCURRENCY = 3;
              for (let i = 0; i < pageFiles.length; i += CONCURRENCY) {
                const chunk = pageFiles.slice(i, i + CONCURRENCY);
                await Promise.all(
                  chunk.map(async (file, cIdx) => {
                    const pIdx = i + cIdx;
                    const pUrl = `${atHomeData.baseUrl}/data-saver/${atHomeData.chapter.hash}/${file}`;
                    try {
                      const blob = await httpGetBlob(pUrl, { timeoutMs: 15000 });
                      if (blob && blob.size > 500) {
                        const ext = file.split('.').pop() || 'jpg';
                        const paddedCh = String(Math.floor(chNum)).padStart(4, '0');
                        const paddedPage = String(pIdx + 1).padStart(3, '0');
                        pages.push({
                          name: `ch_${paddedCh}_p${paddedPage}.${ext}`,
                          blob,
                        });
                      }
                    } catch (e) {
                      console.warn(`[MangaGenerator] Error downloading page:`, e);
                    }
                  })
                );
                // Respectful pacing
                if (i + CONCURRENCY < pageFiles.length) {
                  await new Promise(r => setTimeout(r, 60));
                }
              }
            } catch (e) {
              console.warn(`[MangaGenerator] Error downloading chapter ${chNum}:`, e);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[MangaGenerator] Chapter feed error:', e);
    }

    notifyDownloadProgress(title, 'Consolidando archivo final de lectura...', 96);
    return { coverBlob, coverUrl, pages };
  } catch {
    return {};
  }
}

// ==========================================
// 7. CBZ Generator for Manga, Manhwa, Comics
// ==========================================
export async function generateMangaCbz(
  title: string,
  author: string,
  _pagesData: ComicPanelData[],
  category: 'manga' | 'manhwa' | 'comics' | 'romance' = 'manga',
  _description?: string
): Promise<File> {
  const zip = new JSZip();

  // Try fetching genuine MangaDex / OpenLibrary assets
  let onlineData: { coverBlob?: Blob; coverUrl?: string; pages?: { name: string; blob: Blob }[] } = {};
  try {
    onlineData = await fetchMangaDexOnlineData(title, author, category);
  } catch (err) {
    console.warn('[MangaGenerator] Online fetch unavailable, using illustrated art:', err);
  }

  // If coverBlob is not available yet (e.g. Western comics, graphic novels), fetch official cover
  if (!onlineData.coverBlob) {
    try {
      const realCover = await fetchOfficialCoverUrl(title, author, category);
      if (realCover) {
        onlineData.coverUrl = realCover;
        const cBlob = await fetchCoverBlob(realCover);
        if (cBlob) onlineData.coverBlob = cBlob;
      }
    } catch {}
  }

  // 1. Cover: First entry in zip is 000_portada so it naturally becomes the book cover
  if (onlineData.coverBlob && onlineData.coverBlob.size > 1000) {
    zip.file('000_portada.jpg', onlineData.coverBlob);
  } else {
    const coverSvg = createMangaTankobonCoverSvg(title, author, category);
    zip.file('000_portada.svg', coverSvg);
  }

  // 2. Story Pages (Strictly real scanned pages; never generate 9-page dummy SVGs)
  if (!onlineData.pages || onlineData.pages.length === 0) {
    throw new Error(`No hay episodios reales disponibles en español para «${title}».`);
  }

  for (const p of onlineData.pages) {
    zip.file(p.name, p.blob);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const cleanFileName = `${title.replace(/[\\/:*?"<>|]/g, '').trim()}.cbz`;
  return new File([blob], cleanFileName, { type: 'application/x-cbz' });
}

// ==========================================
// 8. Public-Domain Gutenberg Spanish Classics Map (Verified Full EPUBs)
// ==========================================
export const GUTENBERG_MAP: Record<string, number> = {
  'don quijote de la mancha': 2000,
  'don quijote': 2000,
  'lazarillo de tormes': 320,
  'la celestina': 1619,
  'la metamorfosis': 57448,
  'la odisea': 5737,
  'la iliada': 5614,
  'el conde lucanor': 2008,
  'frankenstein': 65768,
  'dracula': 67098,
  'orgullo y prejuicio': 67115,
  'cumbres borrascosas': 66870,
  'el arte de la guerra': 67119,
  'el principito': 66875,
  'las mil y una noches': 47653,
  'rimas y leyendas': 37537,
  'niebla': 43826,
  'la regenta': 17013,
  'fortunata y jacinta': 17469,
  'dona barbara': 67211,
};

export function findVerifiedGutenbergId(title: string): number | undefined {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]/g, '')
      .trim();

  const normTitle = norm(title);
  for (const [key, id] of Object.entries(GUTENBERG_MAP)) {
    if (normTitle.includes(key) || key.includes(normTitle)) {
      return id;
    }
  }
  return undefined;
}

// ==========================================
// 9. EPUB Book File Generator (Real Full Editions Only)
// ==========================================
export async function generateBookFile(
  title: string,
  _author: string,
  _fallbackChapters?: BookChapterData[],
  explicitGutenbergId?: number
): Promise<File> {
  const safeTitle = title.replace(/[\\/:*?"<>|]/g, '').trim();
  let gutenbergId = explicitGutenbergId || findVerifiedGutenbergId(title);

  // If not in local verified map, query Gutendex in Spanish for a real full EPUB
  if (!gutenbergId) {
    try {
      notifyDownloadProgress(title, 'Buscando edición completa en Project Gutenberg...', 15);
      const res = await httpGetJson(
        `https://gutendex.com/books/?languages=es&search=${encodeURIComponent(title)}`,
        { timeoutMs: 12000 }
      );
      const candidate = (res?.results || []).find(
        (b: any) =>
          b.formats?.['application/epub+zip'] || b.formats?.['application/epub+zip; charset=utf-8']
      );
      if (candidate?.id) {
        gutenbergId = Number(candidate.id);
      }
    } catch {}
  }

  if (!gutenbergId) {
    throw new Error(
      `«${title}» no cuenta con un archivo EPUB completo disponible en las fuentes públicas.`
    );
  }

  notifyDownloadProgress(title, 'Descargando libro íntegro desde Project Gutenberg...', 40);

  const epubUrl = `https://www.gutenberg.org/ebooks/${gutenbergId}.epub3.images`;
  let blob: Blob | null = null;
  try {
    blob = await httpGetBlob(epubUrl, { timeoutMs: 40000 });
  } catch {
    const fallbackUrl = `https://www.gutenberg.org/ebooks/${gutenbergId}.epub.noimages`;
    blob = await httpGetBlob(fallbackUrl, { timeoutMs: 40000 });
  }

  if (!blob || blob.size < 4000) {
    throw new Error(`Error al descargar el EPUB completo de «${title}».`);
  }

  notifyDownloadProgress(title, '¡Libro completo descargado!', 100);
  return new File([blob], `${safeTitle}.epub`, { type: 'application/epub+zip' });
}

// Unused helper retained only for backwards compatibility (never generates dummy books)
export function createDefaultBookChapters(): BookChapterData[] {
  return [];
}

export function createDefaultMangaPanels(): ComicPanelData[] {
  return [];
}
