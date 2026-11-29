import React from 'react';
import { Play, BookOpen, Clock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { Book } from '../types';

export const SpotlightHero: React.FC = () => {
  const { books, openReader, selectedCategoryId } = useApp();

  // Find the most relevant book to continue reading (in progress, or recently read)
  const inProgressBook: Book | undefined = React.useMemo(() => {
    if (selectedCategoryId !== 'cat-all' && selectedCategoryId !== 'cat-reading') {
      return undefined;
    }

    const readingList = books.filter(b => b.progress > 0 && b.progress < 100);
    if (readingList.length > 0) {
      return [...readingList].sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0))[0];
    }

    const recentlyRead = books.filter(b => b.lastReadDate && b.lastReadDate > 0);
    if (recentlyRead.length > 0) {
      return [...recentlyRead].sort((a, b) => (b.lastReadDate || 0) - (a.lastReadDate || 0))[0];
    }
    return undefined;
  }, [books, selectedCategoryId]);

  const [imgError, setImgError] = React.useState(false);

  React.useEffect(() => {
    setImgError(false);
  }, [inProgressBook?.id, inProgressBook?.coverUrl]);

  if (!inProgressBook) {
    return null;
  }

  return (
    <section className="mb-4 sm:mb-5 animate-in fade-in duration-300">
      <div
        onClick={() => openReader(inProgressBook)}
        className="group relative overflow-hidden rounded-3xl bg-white/90 dark:bg-[#1c1d22]/95 border border-rose-200/80 dark:border-zinc-700/70 p-3.5 sm:p-4 shadow-md shadow-rose-900/5 dark:shadow-black/40 backdrop-blur-md cursor-pointer active:scale-[0.99] transition-all"
      >
        {/* Atmospheric blurred cover backdrop */}
        {inProgressBook.coverUrl && !imgError && (
          <img
            src={inProgressBook.coverUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover blur-2xl scale-125 opacity-15 dark:opacity-20 pointer-events-none select-none"
          />
        )}

        <div className="relative flex flex-row items-center gap-3.5 sm:gap-5">
          {/* Compact Left Cover */}
          <div className="relative w-16 sm:w-20 aspect-[3/4.2] rounded-xl sm:rounded-2xl overflow-hidden shadow-md shrink-0 bg-rose-100 dark:bg-zinc-800 border border-rose-200/50 dark:border-zinc-700/60">
            {inProgressBook.coverUrl && !imgError ? (
              <img
                src={inProgressBook.coverUrl}
                alt={inProgressBook.title}
                onError={() => setImgError(true)}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-rose-100 dark:bg-zinc-800">
                <BookOpen className="w-6 h-6 text-rose-400 dark:text-zinc-400" />
              </div>
            )}
          </div>

          {/* Right Info & Single Unmistakable CTA */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="inline-flex items-center gap-1 text-[10px] font-black tracking-wider uppercase text-rose-600 dark:text-rose-400">
                  <Clock className="w-3 h-3" /> Continuar lectura
                </span>
                <span className="text-[10px] font-bold text-slate-500 dark:text-zinc-400">
                  • {inProgressBook.progress}%
                </span>
              </div>

              <h2 className="text-sm sm:text-base font-extrabold text-[#4c0519] dark:text-[#f3f4f6] line-clamp-1 leading-snug">
                {inProgressBook.title}
              </h2>

              <p className="text-[11px] text-[#881337]/75 dark:text-zinc-400 line-clamp-1">
                {inProgressBook.series && inProgressBook.series !== inProgressBook.title
                  ? `${inProgressBook.series} • `
                  : ''}
                Pág. {inProgressBook.currentPage} de {inProgressBook.totalPages}
              </p>
            </div>

            {/* Clean Progress Bar + Resume Pill */}
            <div className="flex items-center gap-3">
              <div className="flex-1 h-1.5 bg-rose-200/60 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-rose-500 to-pink-500 rounded-full transition-all duration-300"
                  style={{ width: `${Math.max(5, inProgressBook.progress)}%` }}
                />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-pink-500 text-white font-bold text-[11px] shadow-sm shadow-rose-500/25 shrink-0">
                <Play className="w-3 h-3 fill-white" />
                <span>Reanudar</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
