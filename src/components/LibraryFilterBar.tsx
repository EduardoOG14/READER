import React, { useState } from 'react';
import { Filter, Star, Tag, X, ChevronDown, ChevronUp, Check, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const LibraryFilterBar: React.FC = () => {
  const {
    searchQuery,
    setSearchQuery,
    selectedTags,
    toggleTagFilter,
    filterRating,
    setFilterRating,
    filterStatus,
    setFilterStatus,
    clearAllFilters,
    allLibraryTags,
  } = useApp();

  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  const activeFiltersCount =
    (filterStatus !== 'all' ? 1 : 0) +
    (filterRating !== null && filterRating > 0 ? 1 : 0) +
    selectedTags.length;

  return (
    <div className="relative w-full shrink-0 border-t border-rose-200/70 bg-[#fff5f8]/90 backdrop-blur-md z-30">
      {/* Expanded Multi-Filter Panel (Opens Upwards from Bottom Bar) */}
      {isExpanded && (
        <div className="absolute bottom-full inset-x-0 mb-2 mx-3 sm:mx-6 max-w-2xl sm:mx-auto p-3.5 rounded-3xl bg-white/95 backdrop-blur-md border border-rose-200/80 shadow-2xl space-y-3.5 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between border-b border-rose-100 pb-2">
            <span className="text-xs font-black uppercase tracking-wider text-rose-600 flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5" />
              <span>Filtros de Biblioteca</span>
            </span>
            <button
              type="button"
              onClick={() => setIsExpanded(false)}
              className="p-1 rounded-full text-rose-400 hover:bg-rose-100 cursor-pointer"
              title="Cerrar panel de filtros"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 1. Estado de Lectura */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#881337]/75 block mb-1.5">
              Estado de Lectura
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { id: 'all', label: 'Todos' },
                { id: 'reading', label: '📖 Leyendo' },
                { id: 'completed', label: '✅ Leídos' },
                { id: 'unread', label: '⏳ Pendientes' },
              ].map(st => {
                const isSelected = filterStatus === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setFilterStatus(st.id as any)}
                    className={`py-1.5 px-1 rounded-xl text-xs font-bold transition-all cursor-pointer text-center border ${
                      isSelected
                        ? 'bg-rose-500 text-white border-transparent shadow-xs'
                        : 'bg-rose-50/70 text-[#4c0519] hover:bg-rose-100/70 border-rose-200/60'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Calificación por Estrellas */}
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#881337]/75 flex items-center gap-1 mb-1.5">
              <Star className="w-3.5 h-3.5 text-rose-500 fill-current" />
              <span>Calificación mínima</span>
            </span>
            <div className="grid grid-cols-5 gap-1.5">
              {[
                { val: null, label: 'Todas' },
                { val: 5, label: '5 ★' },
                { val: 4, label: '4+ ★' },
                { val: 3, label: '3+ ★' },
                { val: 2, label: '2+ ★' },
              ].map(r => {
                const isSelected = filterRating === r.val;
                return (
                  <button
                    key={r.label}
                    type="button"
                    onClick={() => setFilterRating(r.val)}
                    className={`py-1.5 px-1 rounded-xl text-xs font-bold transition-all cursor-pointer text-center border ${
                      isSelected
                        ? 'bg-rose-500 text-white border-transparent shadow-xs'
                        : 'bg-rose-50/70 text-[#4c0519] hover:bg-rose-100/70 border-rose-200/60'
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Etiquetas de la Biblioteca (Tags) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#881337]/75 flex items-center gap-1">
                <Tag className="w-3.5 h-3.5 text-rose-500" />
                <span>Etiquetas Personalizadas</span>
              </span>
              {selectedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => selectedTags.forEach(t => toggleTagFilter(t))}
                  className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
                >
                  Deseleccionar todas
                </button>
              )}
            </div>

            {allLibraryTags.length === 0 ? (
              <div className="p-3 rounded-2xl bg-rose-50/50 border border-dashed border-rose-200 text-center">
                <p className="text-xs text-[#881337]/75 font-medium">
                  Aún no has creado etiquetas. Añádelas desde el botón de opciones en la vista 3D o lista.
                </p>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 pt-0.5 max-h-36 overflow-y-auto">
                {allLibraryTags.map(tag => {
                  const isSelected = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTagFilter(tag)}
                      className={`inline-flex items-center gap-1.5 py-1 px-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                        isSelected
                          ? 'bg-rose-500 text-white border-transparent shadow-xs'
                          : 'bg-rose-50/70 text-[#4c0519] hover:bg-rose-100/70 border-rose-200/60'
                      }`}
                    >
                      <span>#{tag}</span>
                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Search Input Directly Above Library Filters */}
      <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-2.5 pb-0.5">
        <div className="relative">
          <Search className="w-4 h-4 text-rose-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Buscar en mi biblioteca por título, autor o serie..."
            className="w-full pl-10 pr-9 py-2 text-xs sm:text-sm bg-white/90 border border-rose-200/80 rounded-2xl outline-none text-[#4c0519] placeholder-rose-400/70 font-bold focus:ring-2 focus:ring-rose-400/30 transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-rose-400 hover:text-rose-600 cursor-pointer"
              title="Limpiar búsqueda"
            >
              <X className="w-4 h-4 stroke-[2.4]" />
            </button>
          )}
        </div>
      </div>

      {/* Larger Thumb-Friendly Bottom Filter Pills */}
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setIsExpanded(prev => !prev)}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 border ${
            activeFiltersCount > 0 || isExpanded
              ? 'bg-rose-500 text-white border-transparent shadow-xs'
              : 'bg-white/90 text-[#881337] border-rose-200/70 hover:bg-rose-50'
          }`}
        >
          <Filter className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Filtros</span>
          {activeFiltersCount > 0 && (
            <span className="w-4.5 h-4.5 rounded-full bg-white text-rose-600 text-[10.5px] font-black flex items-center justify-center">
              {activeFiltersCount}
            </span>
          )}
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 opacity-80" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 opacity-80" />
          )}
        </button>

        {/* Quick 1-tap status filter pills when collapsed */}
        {activeFiltersCount === 0 && !isExpanded && (
          <div className="flex items-center gap-2 shrink-0">
            {[
              { id: 'reading', label: '📖 Leyendo' },
              { id: 'unread', label: '⏳ Pendientes' },
              { id: 'completed', label: '✅ Leídos' },
            ].map(st => (
              <button
                key={st.id}
                type="button"
                onClick={() => setFilterStatus(st.id as any)}
                className="px-3 py-2 rounded-xl text-xs font-semibold bg-white/80 text-[#881337]/80 border border-rose-200/60 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                {st.label}
              </button>
            ))}
          </div>
        )}

        {/* Selected Tags / Status Pills Preview */}
        <div className="flex items-center gap-2 py-0.5 shrink-0">
          {filterStatus !== 'all' && (
            <span
              onClick={() => setFilterStatus('all')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-bold bg-rose-100 text-rose-700 shrink-0 cursor-pointer hover:opacity-80"
              title="Quitar filtro de estado"
            >
              <span>
                {filterStatus === 'reading'
                  ? '📖 Leyendo'
                  : filterStatus === 'completed'
                  ? '✅ Leídos'
                  : '⏳ Pendientes'}
              </span>
              <X className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
          )}

          {filterRating !== null && filterRating > 0 && (
            <span
              onClick={() => setFilterRating(null)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-bold bg-rose-100 text-rose-700 shrink-0 cursor-pointer hover:opacity-80"
              title="Quitar filtro de estrellas"
            >
              <span>⭐ {filterRating}+ ★</span>
              <X className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
          )}

          {selectedTags.map(tag => (
            <span
              key={tag}
              onClick={() => toggleTagFilter(tag)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] font-bold bg-rose-100 text-rose-700 shrink-0 cursor-pointer hover:opacity-80"
              title="Quitar etiqueta"
            >
              <span>#{tag}</span>
              <X className="w-3.5 h-3.5 stroke-[2.5]" />
            </span>
          ))}
        </div>

        {/* Clear All Filters Button */}
        {activeFiltersCount > 0 && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:text-rose-700 bg-rose-100/70 hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
            title="Restablecer todos los filtros"
          >
            <X className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Limpiar</span>
          </button>
        )}
      </div>
    </div>
  );
};
