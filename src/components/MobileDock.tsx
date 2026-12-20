import React, { useState, useEffect } from 'react';
import { BookOpen, Search, Download, Compass, Menu, Loader2 } from 'lucide-react';
import { downloadQueue, type QueueState } from '../services/downloadQueue';

export type StaticNavSection = 'library' | 'search' | 'explore' | 'downloads' | 'menu';

interface MobileDockProps {
  activeSection: StaticNavSection;
  onSelectSection: (section: StaticNavSection) => void;
}

export const MobileDock: React.FC<MobileDockProps> = ({
  activeSection,
  onSelectSection,
}) => {
  const [queueState, setQueueState] = useState<QueueState>(downloadQueue.getState());

  useEffect(() => {
    return downloadQueue.subscribe(state => setQueueState(state));
  }, []);

  const hasActiveDownloads = queueState.isProcessing || queueState.pendingItems.length > 0;
  const totalActive = queueState.pendingItems.length + (queueState.activeItem ? 1 : 0);

  const items: {
    id: StaticNavSection;
    label: string;
    title: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'library',
      label: 'Biblioteca',
      title: 'Volver a mi biblioteca',
      icon: <BookOpen className="w-5 h-5 stroke-[2.2]" />,
    },
    {
      id: 'search',
      label: 'Buscar',
      title: 'Buscar en mi biblioteca',
      icon: <Search className="w-5 h-5 stroke-[2.2]" />,
    },
    {
      id: 'explore',
      label: 'Catálogo',
      title: 'Explorar catálogo online',
      icon: <Compass className="w-5 h-5 stroke-[2.2]" />,
    },
    {
      id: 'downloads',
      label: 'Descargas',
      title: 'Centro de descargas',
      icon: (
        <div className="relative">
          {hasActiveDownloads ? (
            <Loader2 className="w-5 h-5 animate-spin text-rose-600 dark:text-zinc-200" />
          ) : (
            <Download className="w-5 h-5 stroke-[2.2]" />
          )}
          {totalActive > 0 && (
            <span className="absolute -top-1.5 -right-2.5 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
              {totalActive}
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'menu',
      label: 'Menú',
      title: 'Opciones, añadir obras y ajustes',
      icon: <Menu className="w-5 h-5 stroke-[2.2]" />,
    },
  ];

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed bottom-0 inset-x-0 z-[80] bg-white border-t border-rose-200/90 shadow-[0_-2px_16px_rgba(20,16,10,0.06)] pb-[env(safe-area-inset-bottom,0px)] select-none pointer-events-auto"
    >
      <div className="max-w-3xl mx-auto h-16 grid grid-cols-5 items-stretch px-1 sm:px-3">
        {items.map(item => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              title={item.title}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 px-1 transition-colors cursor-pointer ${
                isActive
                  ? 'text-rose-600 font-black'
                  : 'text-[#881337]/75 hover:text-[#4c0519] font-semibold'
              }`}
            >
              {/* Static top active indicator bar */}
              <span
                className={`absolute top-0 left-1/2 -translate-x-1/2 h-[2.5px] rounded-b-full transition-opacity ${
                  isActive ? 'w-9 bg-rose-500 opacity-100' : 'w-0 opacity-0'
                }`}
              />
              {item.icon}
              <span className="text-[11px] tracking-tight leading-none mt-0.5">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
