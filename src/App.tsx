import React, { useState, useEffect, useMemo } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { CategoryBar } from './components/CategoryBar';
import { LibraryFilterBar } from './components/LibraryFilterBar';
import { SpotlightHero } from './components/SpotlightHero';
import { BookListItem } from './components/BookListItem';
import { EmptyState } from './components/EmptyState';
import { ImportModal } from './components/ImportModal';
import { CategoryManagerModal } from './components/CategoryManagerModal';
import { BookDetailModal } from './components/BookDetailModal';
import { SettingsModal } from './components/SettingsModal';
import { ExploreModal } from './components/ExploreModal';
import { DownloadCenterModal } from './components/DownloadCenterModal';
import { BottomQuickMenuModal } from './components/BottomQuickMenuModal';
import { BottomSearchSheet } from './components/BottomSearchSheet';
import { MobileDock, type StaticNavSection } from './components/MobileDock';
import { ReadingStatsModal } from './components/ReadingStatsModal';
import { BackupRestoreModal } from './components/BackupRestoreModal';
import { ReaderContainer } from './components/Reader/ReaderContainer';
import { ReaderErrorBoundary } from './components/ReaderErrorBoundary';
import { PullToRefresh } from './components/PullToRefresh';
import { CaptchaChallengeModal } from './components/CaptchaChallengeModal';
import { CurvedShelfView, type CoverOriginRect, type ShelfItem } from './components/CurvedShelfView';
import type { Book } from './types';
import { Loader2, CheckCircle2, Layers, ArrowLeft, Download, Play, X, MoreVertical, BookOpen, List, Lock, Bell } from 'lucide-react';
import { useBackHandler, subscribeExitToast } from './services/backButton';
import { downloadQueue, type QueueState, type QueueItem } from './services/downloadQueue';
import {
  subscribePendingUpdates,
  checkLibraryUpdatesInBackground,
  clearPendingUpdatesForSeries,
  type PendingSeriesUpdate,
  type ChapterInfo,
} from './services/mangaUpdateService';
import { getAllBooks } from './services/storage';

const LibraryView: React.FC = () => {
  const { filteredBooks, books, viewMode, setViewMode, settings, isLoading, activeBook, openReader, closeReader, selectedCategoryId, categories, refreshLibrary } = useApp();

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isCatManagerOpen, setIsCatManagerOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isExploreOpen, setIsExploreOpen] = useState(false);
  const [isDownloadCenterOpen, setIsDownloadCenterOpen] = useState(false);
  const [isQuickMenuOpen, setIsQuickMenuOpen] = useState(false);
  const [isSearchSheetOpen, setIsSearchSheetOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [selectedBookForDetails, setSelectedBookForDetails] = useState<{ book: Book; originRect?: CoverOriginRect } | null>(null);
  const [showExitToast, setShowExitToast] = useState(false);
  const [groupBySeries, setGroupBySeries] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('reader_group_by_series');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [selectedSeriesName, setSelectedSeriesName] = useState<string | null>(null);
  const [queueState, setQueueState] = useState<QueueState>(downloadQueue.getState());
  const [downloadCompleteToast, setDownloadCompleteToast] = useState<{ title: string; item: QueueItem } | null>(null);
  const [downloadEnqueuedToast, setDownloadEnqueuedToast] = useState<{ title: string; count: number } | null>(null);
  const [lockedBookToast, setLockedBookToast] = useState<{ title: string; progress: number } | null>(null);
  const [pendingUpdates, setPendingUpdates] = useState<Record<string, PendingSeriesUpdate>>({});

  useEffect(() => {
    downloadQueue.setRefreshHandler(refreshLibrary);
    return downloadQueue.subscribe(state => setQueueState(state));
  }, [refreshLibrary]);

  useEffect(() => {
    return subscribePendingUpdates(setPendingUpdates);
  }, []);

  useEffect(() => {
    if (!isLoading && books.length > 0) {
      checkLibraryUpdatesInBackground(books);
    }
  }, [isLoading, books.length]);

  useEffect(() => {
    let lockTimer: any = null;
    const onLocked = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      setLockedBookToast({ title: detail.title || 'Archivo', progress: detail.progress || 0 });
      clearTimeout(lockTimer);
      lockTimer = setTimeout(() => setLockedBookToast(null), 4000);
    };
    window.addEventListener('reader-locked-book', onLocked);
    return () => {
      window.removeEventListener('reader-locked-book', onLocked);
      clearTimeout(lockTimer);
    };
  }, []);

  const handleDownloadNewEpisodes = (
    seriesTitle: string,
    repBook: Book,
    newChapters: ChapterInfo[]
  ) => {
    if (!newChapters || newChapters.length === 0) return;
    downloadQueue.enqueue(
      {
        id: repBook.sourceId ? `prov-${repBook.providerId || 'mangadex'}-${repBook.sourceId}` : repBook.id,
        title: seriesTitle,
        author: repBook.author || 'Autor',
        category: repBook.categoryIds?.includes('cat-romance') ? 'romance' : 'manga',
        format: 'cbz',
        genre: 'Manga',
        totalPages: repBook.totalPages || 20,
        description: repBook.description || '',
        coverGradient: { from: '#1e1b4b', to: '#0f172a', accent: '#1F3FB0' },
        badgeText: 'MANGA EN ESPAÑOL',
        coverUrl: repBook.coverUrl,
        tags: repBook.tags,
        providerId: (newChapters[0]?.providerId || repBook.providerId) as any,
        sourceId: newChapters[0]?.mangaId || repBook.sourceId,
      },
      newChapters,
      settings.mangaPackagingMode || 'per-chapter'
    );
    clearPendingUpdatesForSeries(seriesTitle);
  };

  useEffect(() => {
    let completeTimeout: any = null;
    let enqueueTimeout: any = null;

    const unsubscribe = downloadQueue.onDownloadEvent(event => {
      if (event.type === 'completed') {
        setDownloadEnqueuedToast(null);
        setDownloadCompleteToast({ title: event.title, item: event.item });
        clearTimeout(completeTimeout);
        completeTimeout = setTimeout(() => {
          setDownloadCompleteToast(null);
        }, 8000);
      } else if (event.type === 'enqueued') {
        setDownloadEnqueuedToast({ title: event.title, count: event.count || 1 });
        clearTimeout(enqueueTimeout);
        enqueueTimeout = setTimeout(() => {
          setDownloadEnqueuedToast(null);
        }, 5000);
      }
    });

    return () => {
      unsubscribe();
      clearTimeout(completeTimeout);
      clearTimeout(enqueueTimeout);
    };
  }, []);

  const handleOpenDownloadedBook = async (item: QueueItem) => {
    setDownloadCompleteToast(null);
    let found = books.find(
      b =>
        b.title.trim().toLowerCase() === item.item.title.trim().toLowerCase() ||
        b.id === item.item.id
    );
    if (!found) {
      try {
        await refreshLibrary();
        const stored = await getAllBooks();
        found = stored.find(
          b =>
            b.title.trim().toLowerCase() === item.item.title.trim().toLowerCase() ||
            b.id === item.item.id
        );
      } catch (e) {
        console.warn('Error finding downloaded book:', e);
      }
    }
    if (found) {
      openReader(found);
    }
  };

  useEffect(() => {
    return subscribeExitToast(visible => {
      setShowExitToast(visible);
    });
  }, []);

  // Back Button Interceptor for Series drilldown (Priority 105)
  useBackHandler(() => {
    if (selectedSeriesName) {
      setSelectedSeriesName(null);
      return true;
    }
    return false;
  }, 105, !!selectedSeriesName);

  // Group books by series
  const seriesGroups = useMemo(() => {
    const map: Record<string, Book[]> = {};
    const standalone: Book[] = [];

    for (const b of filteredBooks) {
      if (b.series && b.series.trim()) {
        const sName = b.series.trim();
        if (!map[sName]) map[sName] = [];
        map[sName].push(b);
      } else {
        standalone.push(b);
      }
    }

    Object.keys(map).forEach(sName => {
      map[sName].sort((a, b) => (a.seriesOrder || 1) - (b.seriesOrder || 1));
    });

    return { map, standalone };
  }, [filteredBooks]);

  const hasAnySeries = Object.keys(seriesGroups.map).length > 0;

  const displayBooks = useMemo(() => {
    if (selectedSeriesName) {
      return seriesGroups.map[selectedSeriesName] || [];
    }
    return filteredBooks;
  }, [selectedSeriesName, seriesGroups, filteredBooks]);

  // Build items for optional 3D Curved Shelf View
  const shelfItems = useMemo<ShelfItem[]>(() => {
    if (groupBySeries && !selectedSeriesName && hasAnySeries) {
      const seriesEntries: ShelfItem[] = (Object.entries(seriesGroups.map) as [string, Book[]][]).map(
        ([sName, sBooks]) => {
          const avgProgress = Math.round(
            sBooks.reduce((acc, b) => acc + (b.progress || 0), 0) / Math.max(1, sBooks.length)
          );
          const resumeTarget =
            sBooks.find(b => b.progress > 0 && b.progress < 100) ||
            sBooks.find(b => b.progress === 0) ||
            sBooks[0];
          const hasCh = sBooks.some(b => b.chapterNumber !== undefined);
          const pendingUpdate = pendingUpdates[sName.trim().toLowerCase()];
          const newCount = pendingUpdate?.newChapters?.length || 0;

          return {
            id: `series-${sName}`,
            title: sName,
            subtitle: `${resumeTarget.author || 'Serie'} • ${hasCh ? `${sBooks.length} CAPÍTULOS` : `${sBooks.length} TOMOS`}`,
            yearOrMeta: `${avgProgress}% COMPLETADO — ${resumeTarget.format.toUpperCase()}`,
            coverUrl: sBooks[0]?.coverUrl,
            progress: avgProgress,
            primaryBook: resumeTarget,
            seriesName: sName,
            chapterCount: sBooks.length,
            isLockedDownloading: sBooks.every(b => b.isDownloading),
            newEpisodesCount: newCount,
          };
        }
      );

      const standaloneEntries: ShelfItem[] = seriesGroups.standalone.map(b => {
        const key = (b.series || b.title.replace(/\s*-\s*Cap\.\s*\d+.*$/i, '')).trim().toLowerCase();
        const newCount = pendingUpdates[key]?.newChapters?.length || 0;
        return {
          id: b.id,
          title: b.title,
          subtitle: `${b.author || 'Obra individual'} • ${b.totalPages} PÁGS`,
          yearOrMeta: `${b.progress}% — ${b.format.toUpperCase()}`,
          coverUrl: b.coverUrl,
          progress: b.isDownloading ? b.downloadProgress || 0 : b.progress,
          primaryBook: b,
          isLockedDownloading: Boolean(b.isDownloading),
          newEpisodesCount: newCount,
        };
      });

      return [...seriesEntries, ...standaloneEntries];
    }

    return displayBooks.map(b => ({
      id: b.id,
      title: b.title,
      subtitle: `${b.author || b.series || 'Obra'} • ${b.totalPages} PÁGS`,
      yearOrMeta: `${b.progress}% — ${b.format.toUpperCase()}`,
      coverUrl: b.coverUrl,
      progress: b.isDownloading ? b.downloadProgress || 0 : b.progress,
      primaryBook: b,
      isLockedDownloading: Boolean(b.isDownloading),
    }));
  }, [groupBySeries, selectedSeriesName, hasAnySeries, seriesGroups, displayBooks, pendingUpdates]);

  // Back Button Interceptors for Modals (Priority 110)
  useBackHandler(() => {
    if (selectedBookForDetails) {
      setSelectedBookForDetails(null);
      return true;
    }
    return false;
  }, 110, !!selectedBookForDetails);

  useBackHandler(() => {
    if (isSettingsOpen) {
      setIsSettingsOpen(false);
      return true;
    }
    return false;
  }, 110, isSettingsOpen);

  useBackHandler(() => {
    if (isCatManagerOpen) {
      setIsCatManagerOpen(false);
      return true;
    }
    return false;
  }, 110, isCatManagerOpen);

  useBackHandler(() => {
    if (isImportOpen) {
      setIsImportOpen(false);
      return true;
    }
    return false;
  }, 110, isImportOpen);

  useBackHandler(() => {
    if (isExploreOpen) {
      setIsExploreOpen(false);
      return true;
    }
    return false;
  }, 110, isExploreOpen);

  useBackHandler(() => {
    if (isDownloadCenterOpen) {
      setIsDownloadCenterOpen(false);
      return true;
    }
    return false;
  }, 110, isDownloadCenterOpen);

  const completedCount = books.filter(b => b.progress >= 100 || b.currentPage >= b.totalPages).length;
  const activeCategory = categories.find(c => c.id === selectedCategoryId);

  const activeNavSection: StaticNavSection = isExploreOpen
    ? 'explore'
    : isDownloadCenterOpen
    ? 'downloads'
    : isSearchSheetOpen
    ? 'search'
    : isQuickMenuOpen || isSettingsOpen || isStatsOpen || isBackupOpen || isImportOpen || isCatManagerOpen
    ? 'menu'
    : 'library';

  const navigateToSection = (section: StaticNavSection) => {
    setSelectedBookForDetails(null);
    setIsSettingsOpen(false);
    setIsCatManagerOpen(false);
    setIsImportOpen(false);
    setIsStatsOpen(false);
    setIsBackupOpen(false);
    setIsQuickMenuOpen(false);
    setIsSearchSheetOpen(false);
    setIsExploreOpen(false);
    setIsDownloadCenterOpen(false);

    if (section === 'library') {
      if (selectedSeriesName) {
        setSelectedSeriesName(null);
      }
      const el = document.getElementById('library-scroll-container');
      if (el) {
        el.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else if (section === 'search') {
      setIsSearchSheetOpen(true);
    } else if (section === 'explore') {
      setIsExploreOpen(true);
    } else if (section === 'downloads') {
      setIsDownloadCenterOpen(true);
    } else if (section === 'menu') {
      setIsQuickMenuOpen(true);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-[#fff0f5] text-[#4c0519] transition-colors duration-300">
      {/* Editorial SVG Paper Grain Overlay (Active only in Papel Editorial theme outside active reader) */}
      {settings.theme === 'editorial' && !activeBook && (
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

      {/* Reader overlay (Hides home, dock and signature completely when active) */}
      {activeBook && (
        <ReaderErrorBoundary onReset={closeReader}>
          <ReaderContainer />
        </ReaderErrorBoundary>
      )}

      {/* Main Header with "READER" branding */}
      <Header
        onOpenImport={() => setIsImportOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenExplore={() => setIsExploreOpen(true)}
        onOpenDownloadCenter={() => setIsDownloadCenterOpen(true)}
        onOpenStats={() => setIsStatsOpen(true)}
      />

      {/* Scrollable Library Area with Pull-To-Refresh */}
      <main className="flex-1 min-h-0 w-full overflow-hidden flex flex-col">
        <PullToRefresh onRefresh={refreshLibrary} className="flex-1 w-full max-w-6xl mx-auto p-4 sm:p-6">
          {isLoading ? (
          <div className="h-72 flex flex-col items-center justify-center text-rose-300 dark:text-zinc-400 gap-3">
            <Loader2 className="w-9 h-9 animate-spin text-rose-500 dark:text-zinc-400" />
            <p className="text-xs font-bold uppercase tracking-wider text-rose-900/60 dark:text-zinc-300">
              Cargando biblioteca READER...
            </p>
          </div>
        ) : filteredBooks.length === 0 ? (
          <EmptyState
            onOpenImport={() => setIsImportOpen(true)}
            onOpenExplore={() => setIsExploreOpen(true)}
          />
        ) : (
          <>
            {/* Spotlight Banner: Continue reading current book (hidden in 3D shelf to keep shelf uncluttered) */}
            {viewMode !== 'shelf' && <SpotlightHero />}

            {/* Collection Section Header / Counter, View Switcher & Sagas Toggle */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 pb-2 border-b border-rose-200/50 text-xs text-[#881337]/75">
              <div className="flex items-center gap-2">
                {selectedSeriesName ? (
                  <button
                    onClick={() => setSelectedSeriesName(null)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-100 font-bold text-rose-700 hover:bg-rose-200 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Todas las Obras</span>
                  </button>
                ) : null}
                <span className="font-bold text-[#4c0519]">
                  {selectedSeriesName
                    ? selectedSeriesName
                    : activeCategory
                    ? activeCategory.name
                    : 'Todas las obras'}
                </span>
                <span>•</span>
                <span>
                  {displayBooks.length} {displayBooks.length === 1 ? 'obra' : 'obras'}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* 1-Tap View Switcher: 3D Shelf (Principal) | Lista (Secundaria) */}
                <div className="inline-flex items-center p-0.5 rounded-xl bg-rose-100/70 border border-rose-200/70">
                  <button
                    onClick={() => setViewMode('shelf')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black tracking-wider uppercase transition-all cursor-pointer flex items-center gap-1 ${
                      viewMode === 'shelf' ? 'bg-rose-500 text-white shadow-2xs' : 'text-[#881337]/80'
                    }`}
                    title="Vista Estantería Curva 3D (Principal)"
                  >
                    <Layers className="w-3 h-3" />
                    <span>3D</span>
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black tracking-wider uppercase transition-all cursor-pointer flex items-center gap-1 ${
                      viewMode === 'list' ? 'bg-white text-rose-600 shadow-2xs' : 'text-[#881337]/80'
                    }`}
                    title="Vista Lista (Secundaria)"
                  >
                    <List className="w-3 h-3" />
                    <span>Lista</span>
                  </button>
                </div>

                {/* Toggle Group by Series */}
                {hasAnySeries && !selectedSeriesName && (
                  <button
                    onClick={() =>
                      setGroupBySeries(prev => {
                        const next = !prev;
                        try {
                          localStorage.setItem('reader_group_by_series', String(next));
                        } catch {}
                        return next;
                      })
                    }
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl font-bold transition-all cursor-pointer ${
                      groupBySeries
                        ? 'bg-rose-500 text-white shadow-xs'
                        : 'bg-rose-100/70 text-[#881337] hover:bg-rose-100'
                    }`}
                    title="Agrupar capítulos y tomos en su carpeta por obra"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{groupBySeries ? 'Carpetas' : 'Sin agrupar'}</span>
                  </button>
                )}

                {completedCount > 0 && (
                  <div className="flex items-center gap-1 font-medium text-emerald-600">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{completedCount} {completedCount === 1 ? 'leído' : 'leídos'}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Optional 3D Curved Shelf View */}
            {viewMode === 'shelf' && !(selectedSeriesName && displayBooks.some(b => b.chapterNumber !== undefined)) ? (
              <CurvedShelfView
                items={shelfItems}
                onOpenBook={b => openReader(b)}
                onOpenDetail={(b, rect) => setSelectedBookForDetails({ book: b, originRect: rect })}
                onOpenSeries={sName => setSelectedSeriesName(sName)}
                onDownloadNewEpisodes={shelfItem => {
                  const seriesTitle = shelfItem.seriesName || shelfItem.title;
                  const key = seriesTitle.trim().toLowerCase();
                  const upd = pendingUpdates[key];
                  if (upd && upd.newChapters.length > 0 && shelfItem.primaryBook) {
                    handleDownloadNewEpisodes(seriesTitle, shelfItem.primaryBook, upd.newChapters);
                  }
                }}
              />
            ) : groupBySeries && !selectedSeriesName && hasAnySeries ? (
              <div className="space-y-6 max-w-4xl mx-auto">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-900/70 mb-2.5 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-rose-500" />
                    <span>Carpetas por Obra ({Object.keys(seriesGroups.map).length})</span>
                  </h4>
                  <div className="flex flex-col gap-2.5">
                    {(Object.entries(seriesGroups.map) as [string, Book[]][]).map(([sName, sBooks]) => {
                      const avgProgress = Math.round(
                        sBooks.reduce((acc: number, b: Book) => acc + (b.progress || 0), 0) / Math.max(1, sBooks.length)
                      );
                      const cover = sBooks[0]?.coverUrl;
                      const resumeTarget =
                        sBooks.find(b => b.progress > 0 && b.progress < 100) ||
                        sBooks.find(b => b.progress === 0) ||
                        sBooks[0];
                      const pendingUpd = pendingUpdates[sName.trim().toLowerCase()];
                      const newEpsCount = pendingUpd?.newChapters?.length || 0;

                      return (
                        <div
                          key={sName}
                          onClick={() => setSelectedSeriesName(sName)}
                          className="flex items-center gap-3.5 p-3 rounded-2xl bg-white/90 border border-rose-200/80 hover:border-rose-400 transition-all cursor-pointer group shadow-2xs hover:shadow-md active:scale-[0.99]"
                        >
                          <div className="relative w-13 h-17 sm:w-14 sm:h-18 rounded-xl overflow-hidden bg-rose-100/60 shrink-0 border border-rose-200/60 flex items-center justify-center">
                            {cover ? (
                              <img src={cover} alt={sName} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" />
                            ) : (
                              <Layers className="w-6 h-6 text-rose-400" />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[9px] font-black px-1.5 py-0.5 rounded-md uppercase tracking-wider bg-rose-100 text-rose-700">
                                {sBooks.some(b => b.chapterNumber !== undefined)
                                  ? `${sBooks.length} cap.`
                                  : `${sBooks.length} tomos`}
                              </span>
                              <h4 className="text-xs sm:text-sm font-bold text-[#4c0519] truncate">
                                {sName}
                              </h4>
                            </div>

                            {newEpsCount > 0 && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation();
                                  if (resumeTarget && pendingUpd) {
                                    handleDownloadNewEpisodes(sName, resumeTarget, pendingUpd.newChapters);
                                  }
                                }}
                                className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-800 text-[10px] font-black cursor-pointer hover:bg-amber-500/25"
                              >
                                <Bell className="w-3 h-3 text-amber-600" />
                                <span>{newEpsCount} nuevos episodios • Descargar</span>
                              </button>
                            )}

                            <div className="flex items-center gap-2 mt-2">
                              <div className="flex-1 h-1.5 bg-rose-100 rounded-full overflow-hidden max-w-48">
                                <div
                                  className="h-full bg-rose-500 rounded-full transition-all"
                                  style={{ width: `${avgProgress}%` }}
                                />
                              </div>
                              <span className="text-[10px] sm:text-[11px] font-semibold text-[#881337]/80">
                                {avgProgress}% completado
                              </span>
                            </div>
                          </div>

                          {resumeTarget && (
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                openReader(resumeTarget);
                              }}
                              className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white font-bold text-[11px] shadow-xs active:scale-95 transition-transform cursor-pointer shrink-0"
                              title={`Reanudar ${resumeTarget.title}`}
                            >
                              <Play className="w-3 h-3 fill-white" />
                              <span>
                                {resumeTarget.chapterNumber !== undefined
                                  ? `Cap. ${resumeTarget.chapterNumber}`
                                  : 'Leer'}
                              </span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Standalone Works in List View */}
                {seriesGroups.standalone.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-900/60 mb-2.5">
                      Obras Individuales ({seriesGroups.standalone.length})
                    </h4>
                    <div className="flex flex-col gap-2.5">
                      {seriesGroups.standalone.map((book: Book) => {
                        const key = (book.series || book.title.replace(/\s*-\s*Cap\.\s*\d+.*$/i, '')).trim().toLowerCase();
                        const upd = pendingUpdates[key];
                        return (
                          <BookListItem
                            key={book.id}
                            book={book}
                            onRead={b => openReader(b)}
                            onOpenDetails={(b, rect) => setSelectedBookForDetails({ book: b, originRect: rect })}
                            newEpisodesCount={upd?.newChapters?.length || 0}
                            onDownloadNewEpisodes={() => {
                              if (upd && upd.newChapters.length > 0) {
                                handleDownloadNewEpisodes(upd.seriesTitle || book.title, book, upd.newChapters);
                              }
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : selectedSeriesName && displayBooks.some(b => b.chapterNumber !== undefined) ? (
              /* Clean Chapter List inside Series Folder (Don't Make Me Think) */
              (() => {
                const firstBook = displayBooks[0];
                const resumeTarget =
                  displayBooks.find(b => b.progress > 0 && b.progress < 100) ||
                  displayBooks.find(b => b.progress === 0) ||
                  firstBook;
                const completedChapters = displayBooks.filter(
                  b => b.progress >= 100 || (b.currentPage >= b.totalPages && b.totalPages > 1)
                ).length;
                const seriesUpdate = pendingUpdates[selectedSeriesName.trim().toLowerCase()];
                const queuedSeriesChapters = downloadQueue.getQueuedChaptersForSeries(selectedSeriesName);

                return (
                  <div className="max-w-4xl mx-auto space-y-4">
                    {/* New Episodes Alert Banner directly on the series */}
                    {seriesUpdate && seriesUpdate.newChapters.length > 0 && firstBook && (
                      <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Bell className="w-5 h-5 text-amber-600 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-black text-amber-900">
                              ¡{seriesUpdate.newChapters.length} {seriesUpdate.newChapters.length === 1 ? 'nuevo episodio disponible' : 'nuevos episodios disponibles'}!
                            </p>
                            <p className="text-[11px] text-amber-800/80 truncate">
                              Desde el capítulo {seriesUpdate.newChapters[0]?.chapter} en adelante
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadNewEpisodes(selectedSeriesName, firstBook, seriesUpdate.newChapters)
                          }
                          className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Descargar nuevos</span>
                        </button>
                      </div>
                    )}

                    {/* Series Header Banner */}
                    <div className="relative overflow-hidden rounded-3xl bg-white/95 dark:bg-zinc-900/95 border border-rose-200/80 dark:border-zinc-800 p-4 flex items-center gap-4 shadow-sm">
                      {firstBook?.coverUrl && (
                        <img
                          src={firstBook.coverUrl}
                          alt=""
                          aria-hidden="true"
                          className="absolute inset-0 w-full h-full object-cover blur-2xl scale-125 opacity-15 pointer-events-none"
                        />
                      )}
                      <div className="relative w-16 sm:w-20 aspect-[3/4.2] rounded-xl overflow-hidden shadow-md shrink-0 bg-rose-100 dark:bg-zinc-800">
                        {firstBook?.coverUrl ? (
                          <img src={firstBook.coverUrl} alt={selectedSeriesName} className="w-full h-full object-cover" />
                        ) : (
                          <BookOpen className="w-6 h-6 text-rose-400 m-auto" />
                        )}
                      </div>

                      <div className="relative flex-1 min-w-0 space-y-1.5">
                        <h3 className="text-base sm:text-lg font-black text-[#4c0519] dark:text-white line-clamp-1">
                          {selectedSeriesName}
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-zinc-400 font-medium">
                          {displayBooks.length} capítulos guardados • {completedChapters} leídos
                        </p>
                        <div className="flex items-center gap-2 pt-1 flex-wrap">
                          {resumeTarget && (
                            <button
                              onClick={() => openReader(resumeTarget)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-pink-500 text-white font-bold text-xs shadow-sm active:scale-95 transition-transform cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-white" />
                              <span>
                                {resumeTarget.progress > 0 && resumeTarget.progress < 100
                                  ? `Continuar Cap. ${resumeTarget.chapterNumber ?? resumeTarget.seriesOrder}`
                                  : `Leer Cap. ${resumeTarget.chapterNumber ?? resumeTarget.seriesOrder}`}
                              </span>
                            </button>
                          )}
                          {firstBook && (
                            <button
                              onClick={() => setSelectedBookForDetails({ book: firstBook })}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 dark:bg-zinc-800 text-[#4c0519] dark:text-zinc-200 border border-rose-200/80 dark:border-zinc-700 font-bold text-xs cursor-pointer hover:bg-rose-100 dark:hover:bg-zinc-700 transition-colors"
                            >
                              <span>Opciones / Más episodios</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Scannable Chapter Rows */}
                    <div className="space-y-2">
                      {displayBooks.map((chBook: Book) => {
                        const isDone =
                          chBook.progress >= 100 ||
                          (chBook.currentPage >= chBook.totalPages && chBook.totalPages > 1);
                        const isReading = chBook.progress > 0 && !isDone;
                        const chLabel =
                          chBook.chapterNumber !== undefined
                            ? `Capítulo ${chBook.chapterNumber}`
                            : chBook.title;

                        return (
                          <div
                            key={chBook.id}
                            onClick={() => openReader(chBook)}
                            className={`flex items-center justify-between gap-3 p-3 rounded-2xl border transition-all cursor-pointer active:scale-[0.99] ${
                              isDone
                                ? 'bg-white/60 dark:bg-zinc-900/50 border-rose-200/50 dark:border-zinc-800/70 opacity-75 hover:opacity-100'
                                : isReading
                                ? 'bg-rose-50/80 dark:bg-zinc-900 border-rose-300 dark:border-rose-500/40 shadow-xs'
                                : 'bg-white/95 dark:bg-zinc-900/90 border-rose-200/80 dark:border-zinc-800 hover:border-rose-400 dark:hover:border-zinc-600'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 font-black text-xs ${
                                  isDone
                                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                    : isReading
                                    ? 'bg-rose-500 text-white'
                                    : 'bg-rose-100 dark:bg-zinc-800 text-[#4c0519] dark:text-zinc-200'
                                }`}
                              >
                                {isDone ? (
                                  <CheckCircle2 className="w-4 h-4" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                                )}
                              </div>

                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-bold text-[#4c0519] dark:text-zinc-100 truncate">
                                  {chLabel}
                                  {chBook.title.includes('—') && (
                                    <span className="font-normal text-slate-500 dark:text-zinc-400 ml-1.5">
                                      — {chBook.title.split('—').slice(1).join('—').trim()}
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-zinc-400 font-medium">
                                  {chBook.totalPages} páginas
                                  {isReading && ` • Pág. ${chBook.currentPage}/${chBook.totalPages} (${chBook.progress}%)`}
                                  {isDone && ' • Leído'}
                                </p>
                              </div>
                            </div>

                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setSelectedBookForDetails({ book: chBook });
                              }}
                              className="p-2 rounded-xl text-slate-400 hover:text-[#4c0519] dark:hover:text-white hover:bg-rose-100/70 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                              title="Opciones del capítulo"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })}

                      {/* Locked / Queued Chapters Downloading in Background (Option B) */}
                      {queuedSeriesChapters.map(qCh => (
                        <div
                          key={`queued-ch-${qCh.chapter}`}
                          onClick={() =>
                            setLockedBookToast({
                              title: `${selectedSeriesName} • Cap. ${qCh.chapter}`,
                              progress: qCh.percent,
                            })
                          }
                          className="flex items-center justify-between gap-3 p-3 rounded-2xl border border-rose-200/60 bg-rose-50/40 opacity-80 cursor-not-allowed"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 bg-rose-100 text-rose-600">
                              {qCh.isDownloading ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Lock className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-bold text-[#4c0519] truncate">
                                Capítulo {qCh.chapter}
                                {qCh.title && qCh.title !== `Capítulo ${qCh.chapter}` && (
                                  <span className="font-normal opacity-75 ml-1.5">— {qCh.title}</span>
                                )}
                              </p>
                              <p className="text-[11px] text-rose-600 font-semibold truncate">
                                🔒 {qCh.isDownloading ? `${qCh.message} (${qCh.percent}%)` : 'En cola — Bloqueado hasta completar 100%'}
                              </p>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            ) : (
              /* Secondary List View */
              <div className="flex flex-col gap-2.5 max-w-4xl mx-auto">
                {displayBooks.map((book: Book) => (
                  <BookListItem
                    key={book.id}
                    book={book}
                    onRead={b => openReader(b)}
                    onOpenDetails={(b, rect) => setSelectedBookForDetails({ book: b, originRect: rect })}
                  />
                ))}
              </div>
            )}

            {/* Permanent Bottom Signature: "By EduardoOG" (Only visible outside reader) */}
            <footer className="w-full py-6 text-center select-none pb-8">
              <p className="text-[11px] font-mono tracking-[0.25em] text-[#881337]/80 dark:text-zinc-400 opacity-60 hover:opacity-95 transition-opacity uppercase font-medium">
                By EduardoOG
              </p>
            </footer>
          </>
        )}
        </PullToRefresh>
      </main>

      {/* Bottom Ergonomic Filters & Categories Dock (Above Static Navigation Bar) */}
      <div className="shrink-0 w-full pb-[var(--bottom-nav-offset)] z-30">
        <LibraryFilterBar />
        <CategoryBar onOpenCategoryManager={() => setIsCatManagerOpen(true)} />
      </div>

      {/* Static Fixed Bottom Navigation Bar */}
      {!activeBook && (
        <MobileDock
          activeSection={activeNavSection}
          onSelectSection={navigateToSection}
        />
      )}

      {/* Modals & Ergonomic Bottom Sheets */}
      <BottomQuickMenuModal
        isOpen={isQuickMenuOpen}
        onClose={() => setIsQuickMenuOpen(false)}
        onOpenImport={() => setIsImportOpen(true)}
        onOpenExplore={() => setIsExploreOpen(true)}
        onOpenDownloadCenter={() => setIsDownloadCenterOpen(true)}
        onOpenCategoryManager={() => setIsCatManagerOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenStats={() => setIsStatsOpen(true)}
        onOpenBackup={() => setIsBackupOpen(true)}
      />

      <ReadingStatsModal
        isOpen={isStatsOpen}
        onClose={() => setIsStatsOpen(false)}
      />

      <BackupRestoreModal
        isOpen={isBackupOpen}
        onClose={() => setIsBackupOpen(false)}
      />

      <BottomSearchSheet
        isOpen={isSearchSheetOpen}
        onClose={() => setIsSearchSheetOpen(false)}
        onOpenBookDetails={b => setSelectedBookForDetails({ book: b })}
        onOpenExplore={() => setIsExploreOpen(true)}
      />

      <ExploreModal
        isOpen={isExploreOpen}
        onClose={() => setIsExploreOpen(false)}
      />

      <DownloadCenterModal
        isOpen={isDownloadCenterOpen}
        onClose={() => setIsDownloadCenterOpen(false)}
        onOpenExplore={() => {
          setIsDownloadCenterOpen(false);
          setIsExploreOpen(true);
        }}
      />

      <ImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
      />

      <CategoryManagerModal
        isOpen={isCatManagerOpen}
        onClose={() => setIsCatManagerOpen(false)}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />

      <BookDetailModal
        book={selectedBookForDetails?.book ?? null}
        originRect={selectedBookForDetails?.originRect}
        isOpen={!!selectedBookForDetails}
        onClose={() => setSelectedBookForDetails(null)}
      />

      {/* Floating Download Queue Pill across Library */}
      {queueState.isProcessing && !activeBook && !isDownloadCenterOpen && (
        <div
          onClick={() => navigateToSection('downloads')}
          className="fixed bottom-[calc(178px+env(safe-area-inset-bottom,0px))] right-4 sm:right-6 z-40 bg-slate-900/95 dark:bg-[#18191c]/95 text-white border border-rose-400/50 rounded-2xl px-4 py-2.5 shadow-2xl backdrop-blur-md flex items-center gap-3 text-xs font-semibold cursor-pointer animate-in fade-in slide-in-from-bottom-3 max-w-sm"
        >
          <Loader2 className="w-4 h-4 animate-spin text-rose-400 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-bold truncate text-[11px]">
              {queueState.activeItem?.progressMessage || `Descargando: ${queueState.activeItem?.item.title}...`}
            </p>
            <div className="w-full bg-slate-700 h-1.5 rounded-full overflow-hidden mt-1">
              <div
                className="bg-gradient-to-r from-rose-500 to-pink-400 h-full transition-all duration-300"
                style={{ width: `${queueState.activeItem?.progressPercent || 15}%` }}
              />
            </div>
          </div>
          {queueState.pendingItems.length > 0 && (
            <span className="text-[10px] font-bold text-rose-300 shrink-0">
              +{queueState.pendingItems.length}
            </span>
          )}
        </div>
      )}

      {/* Global Floating Toast: Download Enqueued in background */}
      {downloadEnqueuedToast && !activeBook && !downloadCompleteToast && (
        <div className="fixed bottom-[calc(178px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-[75] max-w-md w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="bg-slate-900/95 dark:bg-[#18191c]/95 text-white border border-rose-400/50 rounded-2xl p-3 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
                <Download className="w-4 h-4 animate-pulse" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black truncate text-white">
                  Descargando «{downloadEnqueuedToast.title}»
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  {downloadEnqueuedToast.count > 1 ? `${downloadEnqueuedToast.count} episodios en segundo plano.` : 'En segundo plano.'} Puedes cerrar los menús.
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                setDownloadEnqueuedToast(null);
                setIsDownloadCenterOpen(true);
              }}
              className="py-1.5 px-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs shrink-0 cursor-pointer active:scale-95"
            >
              Ver cola
            </button>
          </div>
        </div>
      )}

      {/* Locked Downloading File Warning Toast (Option B) */}
      {lockedBookToast && !activeBook && (
        <div className="fixed bottom-[calc(178px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-[85] max-w-md w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="bg-slate-900/95 text-white border border-amber-400/50 rounded-2xl p-3 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
                <Lock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black truncate text-white">
                  Descargando «{lockedBookToast.title}» ({lockedBookToast.progress}%)
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  Archivo bloqueado hasta que termine al 100%.
                </p>
              </div>
            </div>
            <button
              onClick={() => setLockedBookToast(null)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Global Floating Banner: Download Completed with [ Leer ahora ] */}
      {downloadCompleteToast && !activeBook && (
        <div className="fixed bottom-[calc(178px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-[75] max-w-md w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="bg-slate-900/95 dark:bg-[#18191c]/95 text-white border border-emerald-500/60 rounded-2xl p-3 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-black text-emerald-400 uppercase tracking-wide">
                  ¡Descarga completada!
                </p>
                <p className="text-xs font-bold truncate text-white">
                  {downloadCompleteToast.title}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => handleOpenDownloadedBook(downloadCompleteToast.item)}
                className="py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 shadow-sm active:scale-95 cursor-pointer"
              >
                <Play className="w-3 h-3 fill-white" />
                <span>Leer ahora</span>
              </button>
              <button
                onClick={() => setDownloadCompleteToast(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
                title="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Android Double-Back Exit Toast */}
      {showExitToast && (
        <div className="fixed bottom-[calc(178px+env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2 z-[90] pointer-events-none transition-all duration-200">
          <div className="bg-slate-900/95 dark:bg-[#18191c]/95 text-white dark:text-zinc-100 border border-rose-300/40 dark:border-zinc-600/40 rounded-full px-5 py-2.5 shadow-2xl backdrop-blur-md flex items-center gap-2.5 text-xs font-semibold animate-in fade-in slide-in-from-bottom-2 duration-200">
            <span className="w-2 h-2 rounded-full bg-rose-500 dark:bg-zinc-400 animate-ping" />
            <span>Presiona atrás nuevamente para salir</span>
          </div>
        </div>
      )}

      {/* Global Human Challenge / CAPTCHA Window */}
      <CaptchaChallengeModal />
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <LibraryView />
    </AppProvider>
  );
}
