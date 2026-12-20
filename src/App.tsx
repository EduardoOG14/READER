import React, { useState, useEffect, useMemo } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { CategoryBar } from './components/CategoryBar';
import { LibraryFilterBar } from './components/LibraryFilterBar';
import { SpotlightHero } from './components/SpotlightHero';
import { BookCard } from './components/BookCard';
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
import { MobileDock } from './components/MobileDock';
import { ReadingStatsModal } from './components/ReadingStatsModal';
import { BackupRestoreModal } from './components/BackupRestoreModal';
import { ReaderContainer } from './components/Reader/ReaderContainer';
import { ReaderErrorBoundary } from './components/ReaderErrorBoundary';
import { PullToRefresh } from './components/PullToRefresh';
import { CaptchaChallengeModal } from './components/CaptchaChallengeModal';
import { CurvedShelfView, type CoverOriginRect, type ShelfItem } from './components/CurvedShelfView';
import type { Book } from './types';
import { Loader2, CheckCircle2, Layers, ArrowLeft, Download, Play, X, MoreVertical, BookOpen, LayoutGrid, List } from 'lucide-react';
import { useBackHandler, subscribeExitToast } from './services/backButton';
import { downloadQueue, type QueueState, type QueueItem } from './services/downloadQueue';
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

  useEffect(() => {
    downloadQueue.setRefreshHandler(refreshLibrary);
    return downloadQueue.subscribe(state => setQueueState(state));
  }, [refreshLibrary]);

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
          };
        }
      );

      const standaloneEntries: ShelfItem[] = seriesGroups.standalone.map(b => ({
        id: b.id,
        title: b.title,
        subtitle: `${b.author || 'Obra individual'} • ${b.totalPages} PÁGS`,
        yearOrMeta: `${b.progress}% — ${b.format.toUpperCase()}`,
        coverUrl: b.coverUrl,
        progress: b.progress,
        primaryBook: b,
      }));

      return [...seriesEntries, ...standaloneEntries];
    }

    return displayBooks.map(b => ({
      id: b.id,
      title: b.title,
      subtitle: `${b.author || b.series || 'Obra'} • ${b.totalPages} PÁGS`,
      yearOrMeta: `${b.progress}% — ${b.format.toUpperCase()}`,
      coverUrl: b.coverUrl,
      progress: b.progress,
      primaryBook: b,
    }));
  }, [groupBySeries, selectedSeriesName, hasAnySeries, seriesGroups, displayBooks]);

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

      {/* Responsive Category Navigation Bar */}
      <CategoryBar onOpenCategoryManager={() => setIsCatManagerOpen(true)} />

      {/* Multi-Filter & Tags Interactive Bar */}
      <LibraryFilterBar />

      {/* Scrollable Library Area with Pull-To-Refresh */}
      <main className="flex-1 w-full overflow-hidden flex flex-col">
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
                {/* 1-Tap View Switcher: Grid | List | 3D Shelf */}
                <div className="inline-flex items-center p-0.5 rounded-xl bg-rose-100/70 border border-rose-200/70">
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      viewMode === 'grid' ? 'bg-white text-rose-600 shadow-2xs' : 'text-[#881337]/70'
                    }`}
                    title="Vista Cuadrícula"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 rounded-lg transition-all cursor-pointer ${
                      viewMode === 'list' ? 'bg-white text-rose-600 shadow-2xs' : 'text-[#881337]/70'
                    }`}
                    title="Vista Lista"
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setViewMode('shelf')}
                    className={`px-2 py-1 rounded-lg text-[10px] font-black tracking-wider uppercase transition-all cursor-pointer flex items-center gap-1 ${
                      viewMode === 'shelf' ? 'bg-rose-500 text-white shadow-2xs' : 'text-[#881337]/80'
                    }`}
                    title="Vista Estantería Curva 3D"
                  >
                    <span>3D</span>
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
              />
            ) : groupBySeries && !selectedSeriesName && hasAnySeries ? (
              <div className="space-y-6">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-900/70 dark:text-zinc-400 mb-3 flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-rose-500" />
                    <span>Carpetas por Obra ({Object.keys(seriesGroups.map).length})</span>
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
                    {(Object.entries(seriesGroups.map) as [string, Book[]][]).map(([sName, sBooks]) => {
                      const avgProgress = Math.round(
                        sBooks.reduce((acc: number, b: Book) => acc + (b.progress || 0), 0) / Math.max(1, sBooks.length)
                      );
                      const cover = sBooks[0]?.coverUrl;
                      const resumeTarget =
                        sBooks.find(b => b.progress > 0 && b.progress < 100) ||
                        sBooks.find(b => b.progress === 0) ||
                        sBooks[0];

                      return (
                        <div
                          key={sName}
                          onClick={() => setSelectedSeriesName(sName)}
                          className="group relative cursor-pointer p-2.5 rounded-2xl bg-white/90 dark:bg-zinc-900/90 border border-rose-200/80 dark:border-zinc-800 hover:border-rose-400 dark:hover:border-rose-500/60 transition-all hover:-translate-y-1 flex flex-col justify-between gap-2 shadow-sm"
                        >
                          <div className="relative aspect-[3/4.2] rounded-xl overflow-hidden bg-rose-100/60 dark:bg-zinc-800 flex items-center justify-center">
                            {cover ? (
                              <img src={cover} alt={sName} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                            ) : (
                              <Layers className="w-10 h-10 text-rose-400" />
                            )}
                            <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/70 backdrop-blur-xs text-white font-bold text-[10px] uppercase shadow-xs">
                              {sBooks.some(b => b.chapterNumber !== undefined)
                                ? `${sBooks.length} cap.`
                                : `${sBooks.length} tomos`}
                            </div>

                            {/* 1-Tap Resume Button on Folder */}
                            {resumeTarget && (
                              <button
                                onClick={e => {
                                  e.stopPropagation();
                                  openReader(resumeTarget);
                                }}
                                className="absolute bottom-2 right-2 flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-500 hover:bg-rose-600 text-white font-bold text-[10px] shadow-md active:scale-95 transition-transform cursor-pointer"
                                title={`Reanudar ${resumeTarget.title}`}
                              >
                                <Play className="w-2.5 h-2.5 fill-white" />
                                <span>
                                  {resumeTarget.chapterNumber !== undefined
                                    ? `Cap. ${resumeTarget.chapterNumber}`
                                    : 'Leer'}
                                </span>
                              </button>
                            )}
                          </div>
                          <div className="px-0.5">
                            <h4 className="font-extrabold text-xs sm:text-sm line-clamp-1 text-[#4c0519] dark:text-[#f3f4f6]">
                              {sName}
                            </h4>
                            <div className="flex items-center gap-2 mt-1">
                              <div className="flex-1 h-1 bg-rose-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-rose-500 rounded-full"
                                  style={{ width: `${avgProgress}%` }}
                                />
                              </div>
                              <span className="text-[10px] text-slate-600 dark:text-zinc-400 font-bold shrink-0">
                                {avgProgress}%
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Standalone Works */}
                {seriesGroups.standalone.length > 0 && (
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-900/60 dark:text-zinc-400 mb-3">
                      Obras Individuales ({seriesGroups.standalone.length})
                    </h4>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
                      {seriesGroups.standalone.map((book: Book) => (
                        <BookCard
                          key={book.id}
                          book={book}
                          onRead={b => openReader(b)}
                          onOpenDetails={(b, rect) => setSelectedBookForDetails({ book: b, originRect: rect })}
                        />
                      ))}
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

                return (
                  <div className="max-w-4xl mx-auto space-y-4">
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
                    </div>
                  </div>
                );
              })()
            ) : (
              /* Regular or Selected Series Book Catalog: Grid or List */
              viewMode === 'grid' ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-5">
                  {displayBooks.map((book: Book) => (
                    <BookCard
                      key={book.id}
                      book={book}
                      onRead={b => openReader(b)}
                      onOpenDetails={(b, rect) => setSelectedBookForDetails({ book: b, originRect: rect })}
                    />
                  ))}
                </div>
              ) : (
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
              )
            )}

            {/* Permanent Bottom Signature: "By EduardoOG" (Only visible outside reader) */}
            <footer className="w-full py-8 text-center select-none pb-28 md:pb-8">
              <p className="text-[11px] font-mono tracking-[0.25em] text-[#881337]/80 dark:text-zinc-400 opacity-60 hover:opacity-95 transition-opacity uppercase font-medium">
                By EduardoOG
              </p>
            </footer>
          </>
        )}
        </PullToRefresh>
      </main>

      {/* Floating Bottom Dock for Mobile */}
      {!activeBook && (
        <MobileDock
          onOpenQuickMenu={() => setIsQuickMenuOpen(true)}
          onOpenSearch={() => setIsSearchSheetOpen(true)}
          onOpenExplore={() => setIsExploreOpen(true)}
          onOpenDownloadCenter={() => setIsDownloadCenterOpen(true)}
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
          onClick={() => setIsDownloadCenterOpen(true)}
          className="fixed bottom-24 sm:bottom-6 right-4 sm:right-6 z-40 bg-slate-900/95 dark:bg-[#18191c]/95 text-white border border-rose-400/50 rounded-2xl px-4 py-2.5 shadow-2xl backdrop-blur-md flex items-center gap-3 text-xs font-semibold cursor-pointer animate-in fade-in slide-in-from-bottom-3 max-w-sm"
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
        <div className="fixed bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-3 duration-200">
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

      {/* Global Floating Banner: Download Completed with [ Leer ahora ] */}
      {downloadCompleteToast && !activeBook && (
        <div className="fixed bottom-24 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-md w-[calc(100%-2rem)] animate-in fade-in slide-in-from-bottom-3 duration-200">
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
        <div className="fixed bottom-24 sm:bottom-12 left-1/2 -translate-x-1/2 z-50 pointer-events-none transition-all duration-200">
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
