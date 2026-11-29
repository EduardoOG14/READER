import type { CatalogItem } from '../catalog/types';
import { mangadexProvider } from './mangadexProvider';
import { olympusProvider } from './olympusProvider';
import { m440Provider } from './m440Provider';
import type { MangaProvider, ProviderChapter, ProviderId, ProviderMangaResult } from './types';

const PROVIDERS: Record<ProviderId, MangaProvider> = {
  mangadex: mangadexProvider,
  olympus: olympusProvider,
  m440: m440Provider,
};

export const ALL_PROVIDERS: MangaProvider[] = [
  mangadexProvider,
  olympusProvider,
  m440Provider,
];

export function getProvider(id: ProviderId): MangaProvider {
  return PROVIDERS[id] || mangadexProvider;
}

export async function searchAllProviders(
  query: string,
  options?: { lang?: 'es' | 'en'; providerFilter?: ProviderId | 'all'; promptOnChallenge?: boolean }
): Promise<ProviderMangaResult[]> {
  const lang = options?.lang || 'es';
  const filter = options?.providerFilter || 'all';
  const prompt = options?.promptOnChallenge ?? false;

  const targets = filter === 'all' ? ALL_PROVIDERS : [getProvider(filter)];

  const settled = await Promise.allSettled(
    targets.map(p => p.search(query, lang, prompt))
  );

  const combined: ProviderMangaResult[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      combined.push(...res.value);
    }
  }
  return combined;
}

/**
 * Resolves a CatalogItem (either from the curated local catalog or from live provider search)
 * to its chapters using the specified provider or automatically finding the best Spanish source.
 */
export async function resolveChaptersForCatalogItem(
  item: CatalogItem,
  lang: 'es' | 'en' = 'es'
): Promise<{
  providerId: ProviderId;
  sourceManga: ProviderMangaResult;
  chapters: ProviderChapter[];
} | null> {
  // 1. Direct provider binding when item originated from a live provider search/browse
  if (item.providerId && item.sourceId) {
    const provider = getProvider(item.providerId);
    const mangaObj: ProviderMangaResult = {
      id: item.sourceId,
      providerId: item.providerId,
      providerName: provider.name,
      title: item.title,
      author: item.author,
      description: item.description,
      coverUrl: item.coverUrl,
      category: item.category === 'libros' ? 'manga' : item.category,
      url: item.sourceUrl,
    };

    const chapters = await provider.getChapters(mangaObj, lang, true);
    if (chapters.length > 0) {
      return { providerId: item.providerId, sourceManga: mangaObj, chapters };
    }
  }

  // 2. Auto-search across Spanish sources (MangaDex -> Olympus -> M440)
  const searchOrder: ProviderId[] =
    item.category === 'manhwa'
      ? ['olympus', 'mangadex', 'm440']
      : ['mangadex', 'm440', 'olympus'];

  for (const pid of searchOrder) {
    const provider = getProvider(pid);
    try {
      const results = await provider.search(item.title, lang, false);
      if (results.length > 0) {
        const bestMatch = results[0];
        const chapters = await provider.getChapters(bestMatch, lang, false);
        if (chapters.length > 0) {
          return { providerId: pid, sourceManga: bestMatch, chapters };
        }
      }
    } catch {
      // Try next provider seamlessly
    }
  }

  return null;
}

export function providerResultToCatalogItem(res: ProviderMangaResult): CatalogItem {
  const paletteMap: Record<ProviderId, { from: string; to: string; accent: string }> = {
    mangadex: { from: '#ea580c', to: '#9a3412', accent: '#f97316' },
    olympus: { from: '#0891b2', to: '#155e75', accent: '#06b6d4' },
    m440: { from: '#db2777', to: '#831843', accent: '#ec4899' },
  };

  return {
    id: `prov-${res.providerId}-${res.id}`,
    title: res.title,
    author: res.author || res.providerName,
    category: res.category,
    format: 'cbz',
    genre: res.genres?.slice(0, 2).join(', ') || (res.category === 'manhwa' ? 'Manhwa' : 'Manga'),
    totalPages: res.chapterCount ? res.chapterCount * 20 : 120,
    year: res.year,
    description: res.description || `Disponible en español vía ${res.providerName}.`,
    coverGradient: paletteMap[res.providerId],
    badgeText: res.providerName,
    coverUrl: res.coverUrl,
    tags: [res.providerName, ...(res.genres || [])].slice(0, 4),
    providerId: res.providerId,
    sourceId: res.id,
    sourceUrl: res.url,
  };
}
