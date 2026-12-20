import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  X,
  Search,
  CheckCircle2,
  Play,
  Filter,
  Loader2,
  Download,
  Globe,
  ArrowLeft,
  Layers,
  List,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useBackHandler } from '../services/backButton';
import { SPANISH_CATALOG, type CatalogItem } from '../services/catalogData';
import { gutenbergService } from '../services/gutenbergService';
import { mergeAndDeduplicateCatalog, isBookOwned } from '../services/catalogDeduplication';
import { downloadQueue, type QueueState } from '../services/downloadQueue';
import { fetchOfficialCoverUrl, isMockCover } from '../services/coverFetcher';
import {
  ALL_PROVIDERS,
  getProvider,
  providerResultToCatalogItem,
  resolveChaptersForCatalogItem,
  searchAllProviders,
} from '../services/providers/providerRegistry';
import type { ProviderId } from '../services/providers/types';
import type { ChapterInfo } from '../services/mangaUpdateService';
import { CatalogCoverImage } from './CatalogCoverImage';
import { EpisodeSelectorModal } from './EpisodeSelectorModal';
import { DownloadCenterModal } from './DownloadCenterModal';
import { CurvedShelfView, type ShelfItem } from './CurvedShelfView';
import type { Book } from '../types';

interface ExploreModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type CategoryFilter = 'todos' | 'libros' | 'manga' | 'manhwa' | 'romance';
type SourceFilter = 'all' | ProviderId;
type CatalogViewMode = '3d' | 'list';

export const ExploreModal: React.FC<ExploreModalProps> = ({ isOpen, onClose }) => {
  const { books, openReader, refreshLibrary, settings } = useApp();

  const PAGE_SIZE = 36;
  const [catalogViewMode, setCatalogViewMode] = useState<CatalogViewMode>(() => {
    try {
      const saved = localStorage.getItem('reader_catalog_view_mode');
      if (saved === '3d' || saved === 'list') return saved;
    } catch {}
    return '3d';
  });

  const changeCatalogViewMode = (mode: CatalogViewMode) => {
    setCatalogViewMode(mode);
    try {
      localStorage.setItem('reader_catalog_view_mode', mode);
    } catch {}
  };

  const [activeCategory, setActiveCategory] = useState<CategoryFilter>('todos');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [filterQuery, setFilterQuery] = useState('');
  const [displayLimit, setDisplayLimit] = useState(PAGE_SIZE);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [queueState, setQueueState] = useState<QueueState>(downloadQueue.getState());
  const [isDownloadCenterOpen, setIsDownloadCenterOpen] = useState(false);
  const [selectedMangaForEpisodes, setSelectedMangaForEpisodes] = useState<CatalogItem | null>(null);
  const [gutenbergBooks, setGutenbergBooks] = useState<CatalogItem[]>([]);
  const [providerCatalog, setProviderCatalog] = useState<CatalogItem[]>([]);
  const [isOnlineSearching, setIsOnlineSearching] = useState(false);
  const [activeShelfIndex, setActiveShelfIndex] = useState(0);
  const [resolvedCovers, setResolvedCovers] = useState<Record<string, string>>({});
  const [unavailableIds, setUnavailableIds] = useState<Set<string>>(new Set());
  const [resolvingItemId, setResolvingItemId] = useState<string | null>(null);

  useEffect(() => {
    downloadQueue.setRefreshHandler(refreshLibrary);
    return downloadQueue.subscribe(state => setQueueState(state));
  }, [refreshLibrary]);

  // Load real downloadable books (Project Gutenberg) + live Spanish Manga/Manhwa providers when opening explore
  useEffect(() => {
    if (!isOpen) return;
    if (gutenbergBooks.length === 0) {
      Promise.allSettled([
        gutenbergService.getTopSpanishBooks(1),
        gutenbergService.getTopSpanishBooks(2),
      ]).then(results => {
        const merged: CatalogItem[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value.books?.length) {
            merged.push(...r.value.books);
          }
        }
        if (merged.length > 0) {
          setGutenbergBooks(merged);
        }
      });
    }

    if (providerCatalog.length === 0) {
      Promise.allSettled([
        getProvider('mangadex').browsePopular(1, false),
        getProvider('olympus').browsePopular(1, false),
        getProvider('m440').browsePopular(1, false),
      ]).then(results => {
        const items: CatalogItem[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled') {
            items.push(...r.value.map(providerResultToCatalogItem));
          }
        }
        if (items.length > 0) {
          setProviderCatalog(prev => {
            const map = new Map<string, CatalogItem>();
            prev.forEach(i => map.set(i.id, i));
            items.forEach(i => map.set(i.id, i));
            return Array.from(map.values());
          });
        }
      });
    }
  }, [isOpen]);

  // Load specific provider popular list when user taps a source filter pill
  const handleSourceFilterChange = async (nextSource: SourceFilter) => {
    setSourceFilter(nextSource);
    setDisplayLimit(PAGE_SIZE);
    setActiveShelfIndex(0);
    if (nextSource !== 'all') {
      setIsOnlineSearching(true);
      try {
        const provider = getProvider(nextSource);
        const popular = await provider.browsePopular(1, true);
        if (popular.length > 0) {
          const mapped = popular.map(providerResultToCatalogItem);
          setProviderCatalog(prev => {
            const map = new Map<string, CatalogItem>();
            prev.forEach(i => map.set(i.id, i));
            mapped.forEach(i => map.set(i.id, i));
            return Array.from(map.values());
          });
        }
      } catch (err: any) {
        showToast(err?.message || `No se pudo cargar ${nextSource}.`);
      } finally {
        setIsOnlineSearching(false);
      }
    }
  };

  // Live online search across Gutenberg + Spanish Manga/Manhwa providers when typing >= 3 chars
  useEffect(() => {
    if (!isOpen || !filterQuery.trim() || filterQuery.trim().length < 3) return;
    const lang = settings.preferredLanguage || 'es';
    const timer = setTimeout(async () => {
      setIsOnlineSearching(true);
      try {
        const tasks: Promise<void>[] = [];

        if (activeCategory === 'todos' || activeCategory === 'libros') {
          tasks.push(
            gutenbergService
              .searchSpanishBooks(filterQuery)
              .then(results => {
                if (results && results.length > 0) {
                  setGutenbergBooks(prev => {
                    const map = new Map<string, CatalogItem>();
                    prev.forEach(b => map.set(b.id, b));
                    results.forEach(b => map.set(b.id, b));
                    return Array.from(map.values());
                  });
                }
              })
              .catch(() => {})
          );
        }

        if (activeCategory !== 'libros') {
          const pFilter = sourceFilter === 'all' ? 'all' : sourceFilter;
          tasks.push(
            searchAllProviders(filterQuery, { lang, providerFilter: pFilter, promptOnChallenge: false })
              .then(results => {
                if (results && results.length > 0) {
                  const mapped = results.map(providerResultToCatalogItem);
                  setProviderCatalog(prev => {
                    const map = new Map<string, CatalogItem>();
                    prev.forEach(i => map.set(i.id, i));
                    mapped.forEach(i => map.set(i.id, i));
                    return Array.from(map.values());
                  });
                }
              })
              .catch(() => {})
          );
        }

        await Promise.allSettled(tasks);
      } finally {
        setIsOnlineSearching(false);
      }
    }, 450);

    return () => clearTimeout(timer);
  }, [filterQuery, isOpen, activeCategory, sourceFilter, settings.preferredLanguage]);

  // Android Back Button handler (Priority 110)
  useBackHandler(() => {
    if (isOpen) {
      onClose();
      return true;
    }
    return false;
  }, 110, isOpen);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Full unified catalog (Verified Gutenberg EPUBs + Live Multi-source Manga/Manhwa providers only)
  const fullCatalog = useMemo(() => {
    const baseBooks = mergeAndDeduplicateCatalog(SPANISH_CATALOG, gutenbergBooks);
    let combined: CatalogItem[];
    if (sourceFilter !== 'all') {
      combined = providerCatalog.filter(i => i.providerId === sourceFilter);
    } else {
      const seenIds = new Set(baseBooks.map(i => i.id));
      const extras = providerCatalog.filter(i => !seenIds.has(i.id));
      combined = [...baseBooks, ...extras];
    }
    return combined.filter(i => !unavailableIds.has(i.id));
  }, [gutenbergBooks, providerCatalog, sourceFilter, unavailableIds]);

  const getOwnedBook = useCallback(
    (item: CatalogItem): Book | undefined => {
      return isBookOwned(item, books);
    },
    [books]
  );

  const categoryCounts = useMemo(() => {
    return {
      todos: fullCatalog.length,
      libros: fullCatalog.filter(i => i.category === 'libros').length,
      manga: fullCatalog.filter(i => i.category === 'manga').length,
      manhwa: fullCatalog.filter(i => i.category === 'manhwa').length,
      romance: fullCatalog.filter(i => i.category === 'romance').length,
    };
  }, [fullCatalog]);

  const filteredCatalog = useMemo(() => {
    return fullCatalog.filter(item => {
      if (activeCategory !== 'todos' && item.category !== activeCategory) {
        return false;
      }
      if (!filterQuery.trim()) return true;
      const q = filterQuery.toLowerCase().trim();
      return (
        item.title.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.genre.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    });
  }, [fullCatalog, activeCategory, filterQuery]);

  const visibleItems = useMemo(() => {
    return filteredCatalog.slice(0, displayLimit);
  }, [filteredCatalog, displayLimit]);

  // Items for 3D Curved Shelf (sliced to 36 to keep arc crisp and responsive)
  const shelfCatalogSlice = useMemo(() => {
    return filteredCatalog.slice(0, 36);
  }, [filteredCatalog]);

  const getItemCover = useCallback(
    (item: CatalogItem): string | undefined => {
      const owned = getOwnedBook(item);
      if (owned?.coverUrl && !isMockCover(owned.coverUrl)) return owned.coverUrl;
      if (resolvedCovers[item.id]) return resolvedCovers[item.id];
      if (item.coverUrl && !isMockCover(item.coverUrl)) return item.coverUrl;
      try {
        const cached = localStorage.getItem(`cat_cov_${item.id}`);
        if (cached && !isMockCover(cached)) return cached;
      } catch {}
      return undefined;
    },
    [getOwnedBook, resolvedCovers]
  );

  // Lazily fetch covers for the active item and its immediate neighbors on the 3D shelf
  useEffect(() => {
    if (!isOpen || catalogViewMode !== '3d' || shelfCatalogSlice.length === 0) return;

    const indicesToCheck = [
      activeShelfIndex,
      (activeShelfIndex + 1) % shelfCatalogSlice.length,
      (activeShelfIndex - 1 + shelfCatalogSlice.length) % shelfCatalogSlice.length,
      (activeShelfIndex + 2) % shelfCatalogSlice.length,
      (activeShelfIndex - 2 + shelfCatalogSlice.length) % shelfCatalogSlice.length,
    ];

    let cancelled = false;
    for (const idx of indicesToCheck) {
      const item = shelfCatalogSlice[idx];
      if (!item || getItemCover(item)) continue;
      fetchOfficialCoverUrl(item.title, item.author, item.category)
        .then(url => {
          if (!cancelled && url && !isMockCover(url)) {
            try {
              localStorage.setItem(`cat_cov_${item.id}`, url);
            } catch {}
            setResolvedCovers(prev => (prev[item.id] ? prev : { ...prev, [item.id]: url }));
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [isOpen, catalogViewMode, activeShelfIndex, shelfCatalogSlice, getItemCover]);

  const shelfItems = useMemo<ShelfItem[]>(() => {
    return shelfCatalogSlice.map(item => ({
      id: item.id,
      title: item.title,
      subtitle: `${item.author} • ${item.badgeText}`,
      yearOrMeta: `${item.year ? `${item.year} — ` : ''}${item.genre} (${item.totalPages} págs)`,
      coverUrl: getItemCover(item),
      coverGradient: item.coverGradient,
      formatBadge: item.format.toUpperCase(),
      progress: 0,
    }));
  }, [shelfCatalogSlice, getItemCover]);

  const activeCatalogItem =
    shelfCatalogSlice[Math.min(activeShelfIndex, Math.max(0, shelfCatalogSlice.length - 1))] ||
    shelfCatalogSlice[0];

  const handleCategoryChange = (category: CategoryFilter) => {
    setActiveCategory(category);
    setDisplayLimit(PAGE_SIZE);
    setActiveShelfIndex(0);
  };

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFilterQuery(e.target.value);
    setDisplayLimit(PAGE_SIZE);
    setActiveShelfIndex(0);
  };

  const handleDownloadBook = (item: CatalogItem) => {
    downloadQueue.enqueue(item);
    showToast(`«${item.title}» añadido al Centro de Descargas.`);
  };

  const handleDownloadAllChapters = async (item: CatalogItem) => {
    if (resolvingItemId) return;
    setResolvingItemId(item.id);
    try {
      const lang = settings.preferredLanguage || 'es';
      const result = await resolveChaptersForCatalogItem(item, lang);
      if (!result || result.chapters.length === 0) {
        setUnavailableIds(prev => {
          const next = new Set(prev);
          next.add(item.id);
          return next;
        });
        showToast(`«${item.title}» no tiene episodios completos disponibles en español.`);
        return;
      }

      const ownedNums = new Set<number>();
      const normTitle = item.title.trim().toLowerCase();
      for (const b of books) {
        if (!b.isDownloading && b.series?.trim().toLowerCase() === normTitle && b.chapterNumber !== undefined) {
          ownedNums.add(b.chapterNumber);
        }
      }

      const allMapped: ChapterInfo[] = result.chapters.map(c => ({
        id: c.id,
        chapter: c.chapter,
        title: c.title || `Capítulo ${c.chapter}`,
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

      const missing = allMapped.filter(c => !ownedNums.has(c.chapter));
      const toQueue = missing.length > 0 ? missing : allMapped;

      downloadQueue.enqueue(
        { ...item, providerId: result.providerId, sourceId: result.sourceManga.id },
        toQueue,
        settings.mangaPackagingMode || 'per-chapter'
      );
      showToast(
        `Descargando «${item.title}» (${toQueue.length} ${toQueue.length === 1 ? 'episodio' : 'episodios'}). Podrás leer cada capítulo apenas termine.`
      );
    } catch (err: any) {
      showToast(err?.message || 'Error al obtener episodios disponibles.');
    } finally {
      setResolvingItemId(null);
    }
  };

  const handleReadOwnedBook = (ownedBook: Book) => {
    onClose();
    openReader(ownedBook);
  };

  const handleShelfPrimaryAction = useCallback(
    (shelfItem: ShelfItem) => {
      const catItem = shelfCatalogSlice.find(i => i.id === shelfItem.id);
      if (!catItem) return;
      const owned = getOwnedBook(catItem);
      if (owned) {
        handleReadOwnedBook(owned);
      } else if (catItem.category === 'libros') {
        handleDownloadBook(catItem);
      } else {
        setSelectedMangaForEpisodes(catItem);
      }
    },
    [shelfCatalogSlice, getOwnedBook]
  );

  if (!isOpen) return null;

  const activeOwnedBook = activeCatalogItem ? getOwnedBook(activeCatalogItem) : undefined;
  const activeIsDownloading =
    activeCatalogItem && queueState.activeItem?.item.id === activeCatalogItem.id;
  const activeIsPending =
    activeCatalogItem && queueState.pendingItems.some(q => q.item.id === activeCatalogItem.id);
  const activeIsQueued = Boolean(activeIsDownloading || activeIsPending);

  return (
    <div className="fixed above-bottom-nav z-50 flex flex-col bg-[#fff0f5] text-[#4c0519] overflow-hidden">
      {/* Editorial SVG Paper Grain Overlay when Papel Editorial theme is active */}
      {settings.theme === 'editorial' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 pointer-events-none opacity-55"
          style={{
            mixBlendMode: 'multiply',
            backgroundImage: `url("data:image/svg+xml;utf8,${encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="matrix" values="0 0 0 0 0.45 0 0 0 0 0.42 0 0 0 0 0.38 0 0 0 0.20 0"/></filter><rect width="100%" height="100%" filter="url(#g)"/></svg>`
            )}")`,
            backgroundRepeat: 'repeat',
          }}
        />
      )}

      {/* Floating Toast notification */}
      {toastMessage && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[60] bg-slate-900/95 text-white border border-rose-400/50 rounded-2xl px-4 py-2.5 text-xs font-semibold shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 flex items-center gap-2 pointer-events-none">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Full-Screen Top Header */}
      <header className="shrink-0 bg-[#fff0f5]/95 backdrop-blur-xl border-b border-rose-200/80 px-3 sm:px-6 py-2.5 safe-top z-20">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={onClose}
              className="p-2 -ml-1 rounded-xl bg-white/80 hover:bg-rose-100 text-[#4c0519] border border-rose-200/70 transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 text-xs font-bold"
              title="Volver a mi biblioteca"
            >
              <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
              <span className="hidden sm:inline">Biblioteca</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-black text-[#4c0519] truncate">
                  Catálogo Online
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider bg-emerald-500 text-white shrink-0">
                  Español
                </span>
              </div>
              <p className="text-[11px] text-[#881337]/75 font-medium truncate">
                {filteredCatalog.length} obras disponibles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 1-Tap View Mode Toggle: 3D (Primary) | Lista (Secondary) */}
            <div className="inline-flex items-center p-0.5 rounded-xl bg-rose-100/80 border border-rose-200/70">
              <button
                onClick={() => changeCatalogViewMode('3d')}
                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1 ${
                  catalogViewMode === '3d'
                    ? 'bg-rose-500 text-white shadow-2xs'
                    : 'text-[#881337]/80'
                }`}
                title="Vista 3D (Principal)"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>3D</span>
              </button>
              <button
                onClick={() => changeCatalogViewMode('list')}
                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-1 ${
                  catalogViewMode === 'list'
                    ? 'bg-white text-rose-600 shadow-2xs'
                    : 'text-[#881337]/80'
                }`}
                title="Vista Tarjetas / Lista (Secundaria)"
              >
                <List className="w-3.5 h-3.5" />
                <span>Lista</span>
              </button>
            </div>

            <button
              onClick={() => setIsDownloadCenterOpen(true)}
              className="relative py-2 px-2.5 sm:px-3 rounded-xl bg-white/90 hover:bg-rose-100 text-rose-700 border border-rose-200/80 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer transition-all active:scale-95"
              title="Abrir Centro de Descargas"
            >
              <Download className="w-4 h-4 text-rose-600 stroke-[2.3]" />
              <span className="hidden md:inline">Descargas</span>
              {(queueState.pendingItems.length > 0 || queueState.activeItem) && (
                <span className="w-5 h-5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                  {queueState.pendingItems.length + (queueState.activeItem ? 1 : 0)}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Full-Screen Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {filteredCatalog.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
            <Filter className="w-9 h-9 text-rose-400 mx-auto" />
            <p className="text-sm font-bold text-[#881337]">
              No se encontraron obras que coincidan con tu búsqueda.
            </p>
          </div>
        ) : catalogViewMode === '3d' ? (
          /* PRIMARY VIEW: >=50% 3D Curved Shelf + ~50% Status, Title, Author, Synopsis & Download Panel */
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Top Half (>= 50%): Large 3D Books Showcase */}
            <div className="flex-[1.12] min-h-[240px] w-full overflow-hidden">
              <CurvedShelfView
                items={shelfItems}
                compact
                hideCaption
                onActiveItemChange={(_item, idx) => setActiveShelfIndex(idx)}
                onItemClick={handleShelfPrimaryAction}
                onPlayClick={handleShelfPrimaryAction}
              />
            </div>

            {/* Bottom Half: Status, Title, Author, Synopsis & Download Actions */}
            {activeCatalogItem && (
              <div className="flex-[0.88] min-h-0 w-full max-w-4xl mx-auto px-3 sm:px-6 pb-3 pt-1 flex flex-col">
                <div className="flex-1 min-h-0 p-3.5 sm:p-5 rounded-3xl bg-white/95 border border-rose-200/80 shadow-sm flex flex-col justify-between gap-2.5">
                  {/* Status + Format / Source Meta Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap shrink-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {activeOwnedBook ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-700 border border-emerald-500/30">
                          <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                          <span>
                            En tu biblioteca
                            {activeOwnedBook.progress > 0 ? ` • ${activeOwnedBook.progress}%` : ''}
                          </span>
                        </span>
                      ) : activeIsDownloading ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-500/15 text-rose-700 border border-rose-400/40">
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          <span>Descargando {queueState.activeItem?.progressPercent || 0}%</span>
                        </span>
                      ) : activeIsPending ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-700 border border-amber-400/40">
                          <span>En cola de descargas</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-sky-500/15 text-sky-700 border border-sky-400/30">
                          <span>Disponible para descargar</span>
                        </span>
                      )}

                      <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-rose-500 text-white">
                        {activeCatalogItem.format.toUpperCase()}
                      </span>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider text-white"
                        style={{ backgroundColor: activeCatalogItem.coverGradient.accent }}
                      >
                        {activeCatalogItem.badgeText}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#881337]/80">
                      {activeCatalogItem.year && (
                        <>
                          <span className="font-mono">{activeCatalogItem.year}</span>
                          <span>•</span>
                        </>
                      )}
                      <span>{activeCatalogItem.genre}</span>
                      <span>•</span>
                      <span>{activeCatalogItem.totalPages} págs</span>
                    </div>
                  </div>

                  {/* Title, Author & Scrollable Synopsis */}
                  <div className="flex-1 min-h-0 flex flex-col gap-1 overflow-y-auto pr-0.5">
                    <div>
                      <h3 className="text-base sm:text-xl font-black text-rose-600 leading-tight line-clamp-2">
                        {activeCatalogItem.title}
                      </h3>
                      <p className="text-xs sm:text-sm font-semibold text-[#881337]/80 mt-0.5">
                        {activeCatalogItem.author}
                      </p>
                    </div>

                    <p className="font-editorial-serif text-xs sm:text-sm text-[#4c0519]/90 leading-relaxed pt-1">
                      {activeCatalogItem.description}
                    </p>
                  </div>

                  {/* Download / Read Action Buttons */}
                  <div className="pt-2 border-t border-rose-100 flex flex-wrap items-center gap-2 shrink-0">
                    {activeOwnedBook ? (
                      <>
                        <button
                          onClick={() => handleReadOwnedBook(activeOwnedBook)}
                          className="flex-1 min-w-[140px] py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition-all"
                        >
                          <Play className="w-4 h-4 fill-white" />
                          <span>Leer ahora</span>
                        </button>

                        {activeCatalogItem.category !== 'libros' && (
                          <button
                            onClick={() => setSelectedMangaForEpisodes(activeCatalogItem)}
                            className="py-2.5 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 font-bold text-xs sm:text-sm flex items-center gap-1.5 cursor-pointer active:scale-98 transition-all"
                          >
                            <Download className="w-4 h-4" />
                            <span>Más episodios</span>
                          </button>
                        )}
                      </>
                    ) : activeCatalogItem.category === 'libros' ? (
                      <button
                        onClick={() => handleDownloadBook(activeCatalogItem)}
                        disabled={activeIsQueued}
                        className="w-full py-2.5 sm:py-3 px-4 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-600 hover:to-pink-600 text-white font-black text-xs sm:text-sm shadow-md active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        {activeIsDownloading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Descargando ({queueState.activeItem?.progressPercent}%)...</span>
                          </>
                        ) : activeIsPending ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin opacity-75" />
                            <span>En cola de descargas...</span>
                          </>
                        ) : (
                          <>
                            <Download className="w-4 h-4 stroke-[2.4]" />
                            <span>Descargar libro completo</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="w-full flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => handleDownloadAllChapters(activeCatalogItem)}
                          disabled={activeIsQueued || resolvingItemId === activeCatalogItem.id}
                          className="flex-1 min-w-[170px] py-2.5 sm:py-3 px-4 rounded-2xl bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-600 hover:to-pink-600 text-white font-black text-xs sm:text-sm shadow-md active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          {activeIsDownloading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Descargando ({queueState.activeItem?.progressPercent}%)...</span>
                            </>
                          ) : activeIsPending || resolvingItemId === activeCatalogItem.id ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin opacity-75" />
                              <span>Preparando episodios...</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-4 h-4 stroke-[2.4]" />
                              <span>Descargar todos los episodios</span>
                            </>
                          )}
                        </button>

                        <button
                          onClick={() => setSelectedMangaForEpisodes(activeCatalogItem)}
                          disabled={activeIsQueued}
                          className="py-2.5 sm:py-3 px-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          title="Elegir episodios específicos"
                        >
                          <List className="w-4 h-4" />
                          <span>Elegir</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* SECONDARY VIEW: Full-Screen Scrollable Catalog Cards */
          <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 pb-6">
            <div className="max-w-6xl mx-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
                {visibleItems.map(item => {
                  const ownedBook = getOwnedBook(item);
                  const isItemActive = queueState.activeItem?.item.id === item.id;
                  const isItemPending = queueState.pendingItems.some(q => q.item.id === item.id);
                  const isQueued = isItemActive || isItemPending;

                  return (
                    <div
                      key={item.id}
                      className="p-3 sm:p-3.5 rounded-2xl bg-white border border-rose-200/80 hover:border-rose-300 transition-all flex flex-col justify-between gap-2.5 shadow-xs"
                    >
                      <div className="flex gap-3 items-start">
                        <div className="relative w-20 sm:w-24 aspect-[3/4.2] rounded-xl overflow-hidden shrink-0 shadow-md border border-rose-200/60 bg-slate-900/10">
                          <CatalogCoverImage item={item} ownedCoverUrl={ownedBook?.coverUrl} />
                          <span className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-black/60 text-white backdrop-blur-xs">
                            {item.format.toUpperCase()}
                          </span>
                        </div>

                        <div className="flex-1 min-w-0 flex flex-col justify-between self-stretch">
                          <div>
                            <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                              <span
                                className="px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider uppercase text-white shadow-2xs"
                                style={{ backgroundColor: item.coverGradient.accent }}
                              >
                                {item.badgeText}
                              </span>
                              {item.year && (
                                <span className="text-[10px] font-mono text-slate-500">
                                  {item.year}
                                </span>
                              )}
                            </div>

                            <h4
                              className="font-extrabold text-sm sm:text-base leading-snug line-clamp-2 text-[#4c0519]"
                              title={item.title}
                            >
                              {item.title}
                            </h4>
                            <p className="text-xs text-slate-700 font-medium truncate mt-0.5">
                              {item.author}
                            </p>
                          </div>

                          <div className="pt-1 flex items-center justify-between text-[11px] text-slate-600 font-mono">
                            <span className="font-sans font-semibold text-rose-700 truncate max-w-[130px]">
                              {item.genre}
                            </span>
                            <span className="shrink-0">{item.totalPages} págs</span>
                          </div>
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 line-clamp-2 leading-relaxed">
                        {item.description}
                      </p>

                      <div className="pt-2 border-t border-rose-100">
                        {ownedBook ? (
                          <div className="flex items-center gap-2">
                            <div className="flex-1 flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl bg-emerald-500/15 text-emerald-700 font-bold text-[11px] border border-emerald-500/30">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              <span className="truncate">En biblioteca</span>
                            </div>

                            {item.category !== 'libros' && (
                              <button
                                onClick={() => setSelectedMangaForEpisodes(item)}
                                className="py-2 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs flex items-center gap-1 border border-rose-200/80 transition-colors cursor-pointer shrink-0"
                                title="Descargar más episodios"
                              >
                                <Download className="w-3.5 h-3.5 text-rose-600" />
                                <span>Episodios</span>
                              </button>
                            )}

                            <button
                              onClick={() => handleReadOwnedBook(ownedBook)}
                              className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer shrink-0"
                              title="Abrir y leer ahora"
                            >
                              <Play className="w-3.5 h-3.5 fill-white" />
                              <span>Leer</span>
                            </button>
                          </div>
                        ) : item.category === 'libros' ? (
                          <button
                            onClick={() => handleDownloadBook(item)}
                            disabled={isQueued}
                            className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-600 hover:to-pink-600 text-white font-bold text-xs shadow-xs active:scale-98 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            {isItemActive ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>Descargando ({queueState.activeItem?.progressPercent}%)...</span>
                              </>
                            ) : isItemPending ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin opacity-60" />
                                <span>En cola de descargas...</span>
                              </>
                            ) : (
                              <>
                                <Download className="w-4 h-4 stroke-[2.2]" />
                                <span>Descargar completo</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleDownloadAllChapters(item)}
                              disabled={isQueued || resolvingItemId === item.id}
                              className="flex-1 py-2.5 px-3 rounded-xl bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-600 hover:to-pink-600 text-white font-bold text-xs shadow-xs active:scale-98 transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {isItemActive ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>{queueState.activeItem?.progressPercent}%</span>
                                </>
                              ) : isItemPending || resolvingItemId === item.id ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin opacity-70" />
                                  <span>Preparando...</span>
                                </>
                              ) : (
                                <>
                                  <Download className="w-3.5 h-3.5 stroke-[2.2]" />
                                  <span>Descargar todo</span>
                                </>
                              )}
                            </button>

                            <button
                              onClick={() => setSelectedMangaForEpisodes(item)}
                              disabled={isQueued}
                              className="py-2.5 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/80 font-bold text-xs cursor-pointer disabled:opacity-50"
                              title="Elegir episodios"
                            >
                              <List className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {visibleItems.length < filteredCatalog.length && (
                <div className="pt-2 pb-4 flex flex-col sm:flex-row items-center justify-center gap-2.5">
                  <button
                    onClick={() =>
                      setDisplayLimit(prev => Math.min(prev + PAGE_SIZE, filteredCatalog.length))
                    }
                    className="w-full sm:w-auto px-6 py-2.5 rounded-2xl bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98"
                  >
                    <span>
                      Cargar más obras (+
                      {Math.min(PAGE_SIZE, filteredCatalog.length - visibleItems.length)})
                    </span>
                  </button>
                  <button
                    onClick={() => setDisplayLimit(filteredCatalog.length)}
                    className="text-xs font-semibold text-rose-600 hover:underline px-3 py-1.5 cursor-pointer"
                  >
                    Mostrar todas ({filteredCatalog.length})
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Ergonomic Search & Filters Dock */}
      <div className="shrink-0 bg-[#fff5f8]/95 backdrop-blur-xl border-t border-rose-200/80 px-3 sm:px-6 py-3 z-20">
        <div className="max-w-6xl mx-auto space-y-2.5">
          {/* Search Input */}
          <div className="relative">
            <Search className="w-4.5 h-4.5 text-rose-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filterQuery}
              onChange={handleQueryChange}
              placeholder="Buscar libro, manga, manhwa o autor..."
              className="w-full pl-11 pr-10 py-2.5 sm:py-3 text-sm bg-white/90 border border-rose-200/80 rounded-2xl outline-none text-[#4c0519] placeholder-rose-400/70 font-bold focus:ring-2 focus:ring-rose-400/30 transition-all"
            />
            {isOnlineSearching && (
              <div className={`absolute ${filterQuery ? 'right-10' : 'right-3.5'} top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-xs text-rose-500 font-semibold pointer-events-none`}>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="hidden sm:inline">Buscando...</span>
              </div>
            )}
            {filterQuery && (
              <button
                onClick={() => {
                  setFilterQuery('');
                  setDisplayLimit(PAGE_SIZE);
                  setActiveShelfIndex(0);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-rose-400 hover:text-rose-600 cursor-pointer"
              >
                <X className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>

          {/* Sources Strip */}
          {activeCategory !== 'libros' && (
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar text-xs">
              <span className="flex items-center gap-1 text-[#881337]/75 font-bold shrink-0 pr-1">
                <Globe className="w-3.5 h-3.5" /> Fuentes:
              </span>
              {[
                { id: 'all', label: 'Todas' },
                ...ALL_PROVIDERS.map(p => ({ id: p.id, label: p.name })),
              ].map(src => (
                <button
                  key={src.id}
                  onClick={() => handleSourceFilterChange(src.id as SourceFilter)}
                  className={`px-3 py-1.5 rounded-xl font-bold transition-all shrink-0 cursor-pointer border ${
                    sourceFilter === src.id
                      ? 'bg-rose-500 text-white border-transparent shadow-2xs'
                      : 'bg-white/80 text-[#4c0519] border-rose-200/70 hover:bg-rose-50'
                  }`}
                >
                  {src.label}
                </button>
              ))}
            </div>
          )}

          {/* Category Filter Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar text-xs sm:text-[13px]">
            {[
              { id: 'todos', label: `🌟 Todos (${categoryCounts.todos})` },
              { id: 'libros', label: `📚 Libros (${categoryCounts.libros})` },
              { id: 'manga', label: `⛩️ Mangas (${categoryCounts.manga})` },
              { id: 'manhwa', label: `🇰🇷 Manhwas (${categoryCounts.manhwa})` },
              { id: 'romance', label: `💖 Romance (${categoryCounts.romance})` },
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => handleCategoryChange(tab.id as CategoryFilter)}
                className={`px-3.5 py-2 rounded-xl font-black transition-all shrink-0 cursor-pointer ${
                  activeCategory === tab.id
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'bg-white/80 text-[#881337] border border-rose-200/70 hover:bg-rose-100 font-bold'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sub-modals */}
      <EpisodeSelectorModal
        item={selectedMangaForEpisodes}
        isOpen={!!selectedMangaForEpisodes}
        onClose={() => setSelectedMangaForEpisodes(null)}
        onEnqueued={(title, count) =>
          showToast(`«${title}» (${count} eps) añadido al Centro de Descargas.`)
        }
        onUnavailable={itemId =>
          setUnavailableIds(prev => {
            const next = new Set(prev);
            next.add(itemId);
            return next;
          })
        }
      />

      <DownloadCenterModal
        isOpen={isDownloadCenterOpen}
        onClose={() => setIsDownloadCenterOpen(false)}
      />
    </div>
  );
};
