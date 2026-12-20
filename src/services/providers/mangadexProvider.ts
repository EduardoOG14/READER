import { httpGetJson } from '../httpClient';
import { isTitleMatch, normalizeSearchTitle } from '../mangaSearchService';
import type { MangaProvider, ProviderChapter, ProviderMangaResult } from './types';

const BASE_API = 'https://api.mangadex.org';

function extractLocalizedTitle(titleObj: Record<string, string> | undefined, altTitles?: Record<string, string>[]): string {
  if (titleObj) {
    if (titleObj.es) return titleObj.es;
    if (titleObj['es-la']) return titleObj['es-la'];
    if (titleObj.en) return titleObj.en;
    const first = Object.values(titleObj)[0];
    if (first) return first;
  }
  if (Array.isArray(altTitles)) {
    for (const alt of altTitles) {
      if (alt.es) return alt.es;
      if (alt['es-la']) return alt['es-la'];
    }
  }
  return 'Manga sin título';
}

function extractLocalizedDescription(descObj: Record<string, string> | undefined): string {
  if (!descObj) return 'Obra disponible en MangaDex en español.';
  return descObj.es || descObj['es-la'] || descObj.en || Object.values(descObj)[0] || 'Obra disponible en MangaDex.';
}

function mapMangaDexItem(m: any): ProviderMangaResult {
  const attr = m.attributes || {};
  const rels: any[] = m.relationships || [];
  const coverRel = rels.find(r => r.type === 'cover_art');
  const authorRel = rels.find(r => r.type === 'author' || r.type === 'artist');

  const coverFile = coverRel?.attributes?.fileName;
  const coverUrl = coverFile
    ? `https://uploads.mangadex.org/covers/${m.id}/${coverFile}.512.jpg`
    : undefined;

  const tags: string[] = (attr.tags || [])
    .map((t: any) => t.attributes?.name?.es || t.attributes?.name?.en)
    .filter(Boolean)
    .slice(0, 4);

  const isManhwa =
    attr.originalLanguage === 'ko' ||
    attr.originalLanguage === 'zh' ||
    tags.some(t => /long strip|webtoon|manhwa/i.test(t));

  const isRomance = tags.some(t => /romance/i.test(t));

  return {
    id: m.id,
    providerId: 'mangadex',
    providerName: 'MangaDex',
    title: extractLocalizedTitle(attr.title, attr.altTitles),
    author: authorRel?.attributes?.name || 'Autor MangaDex',
    description: extractLocalizedDescription(attr.description),
    coverUrl,
    category: isManhwa ? 'manhwa' : isRomance ? 'romance' : 'manga',
    url: `https://mangadex.org/title/${m.id}`,
    year: attr.year || undefined,
    genres: tags,
  };
}

/**
 * Automatic Quality & Fidelity Scorer for scanlation releases.
 * Picks the highest-fidelity group upload in the target language without user intervention.
 */
function scoreChapterCandidate(ch: any, targetLang: 'es' | 'en'): number {
  const attr = ch.attributes || {};
  const pages = attr.pages || 0;
  const lang = attr.translatedLanguage || '';
  const rels: any[] = ch.relationships || [];
  const groupRel = rels.find(r => r.type === 'scanlation_group');
  const groupAttr = groupRel?.attributes;

  let score = 0;

  // 1. Strict language priority
  if (targetLang === 'es') {
    if (lang === 'es-la') score += 110;
    else if (lang === 'es') score += 105;
  } else if (lang === 'en') {
    score += 100;
  }

  // 2. Page completeness (avoid 1-2 page teasers/announcements)
  if (pages >= 10) score += 45;
  else if (pages >= 5) score += 30;
  else if (pages <= 2) score -= 60;
  score += Math.min(30, pages * 0.8);

  // 3. Scanlation group reputation & verification
  if (groupAttr) {
    score += 15;
    if (groupAttr.official || groupAttr.verified) score += 25;
    if (groupAttr.name && !/auto|bot|machine|mtl/i.test(groupAttr.name)) {
      score += 10;
    } else {
      score -= 25; // Penalize machine-translated (MTL) groups
    }
  }

  // 4. Metadata completeness
  if (attr.title && String(attr.title).trim().length > 0) score += 5;
  if (attr.volume && !isNaN(parseInt(attr.volume, 10))) score += 4;

  return score;
}

async function fetchAllMangaDexFeed(
  mangaId: string,
  langs: string[],
  maxToCollect = 1000
): Promise<any[]> {
  let offset = 0;
  let total = 0;
  const collected: any[] = [];
  const langParams = langs.map(l => `translatedLanguage[]=${l}`).join('&');

  while (offset < maxToCollect) {
    const limit = Math.min(100, maxToCollect - offset);
    const url = `${BASE_API}/manga/${mangaId}/feed?${langParams}&includes[]=scanlation_group&order[chapter]=asc&limit=${limit}&offset=${offset}`;
    try {
      const json = await httpGetJson(url, { timeoutMs: 15000 });
      const batch = json?.data || [];
      if (batch.length === 0) break;

      total = json?.total || 0;
      const hosted = batch.filter((c: any) => !c.attributes?.externalUrl && (c.attributes?.pages || 0) > 0);
      collected.push(...hosted);

      offset += batch.length;
      if (offset >= total) break;
    } catch {
      break;
    }
  }

  return collected;
}

let cachedRomanceTagId: string | null = null;

async function getRomanceTagId(): Promise<string | null> {
  if (cachedRomanceTagId) return cachedRomanceTagId;
  try {
    const json = await httpGetJson(`${BASE_API}/manga/tag`, { timeoutMs: 10000 });
    const list: any[] = json?.data || [];
    const found = list.find(t => {
      const en = String(t?.attributes?.name?.en || '').toLowerCase();
      return en === 'romance';
    });
    if (found?.id) {
      cachedRomanceTagId = found.id;
      return found.id;
    }
  } catch {}
  return null;
}

/**
 * Fetches popular Spanish-translated Manhwas (KR/ZH) from MangaDex.
 */
export async function browseMangaDexManhwas(page = 1): Promise<ProviderMangaResult[]> {
  const limit = 60;
  const offset = Math.max(0, (page - 1) * limit);
  const url =
    `${BASE_API}/manga?availableTranslatedLanguage[]=es&availableTranslatedLanguage[]=es-la` +
    `&originalLanguage[]=ko&originalLanguage[]=zh` +
    `&order[followedCount]=desc&limit=${limit}&offset=${offset}` +
    `&includes[]=cover_art&includes[]=author&contentRating[]=safe&contentRating[]=suggestive`;

  const json = await httpGetJson(url, { timeoutMs: 15000 });
  return (json?.data || []).map(mapMangaDexItem);
}

/**
 * Fetches popular Spanish-translated Romance works from MangaDex using the dynamically resolved Romance tag.
 */
export async function browseMangaDexRomance(page = 1): Promise<ProviderMangaResult[]> {
  const romanceId = await getRomanceTagId();
  if (!romanceId) return [];
  const limit = 60;
  const offset = Math.max(0, (page - 1) * limit);
  const url =
    `${BASE_API}/manga?availableTranslatedLanguage[]=es&availableTranslatedLanguage[]=es-la` +
    `&includedTags[]=${encodeURIComponent(romanceId)}` +
    `&order[followedCount]=desc&limit=${limit}&offset=${offset}` +
    `&includes[]=cover_art&includes[]=author&contentRating[]=safe&contentRating[]=suggestive`;

  const json = await httpGetJson(url, { timeoutMs: 15000 });
  return (json?.data || []).map((m: any) => {
    const mapped = mapMangaDexItem(m);
    return { ...mapped, category: 'romance' as const };
  });
}

export const mangadexProvider: MangaProvider = {
  id: 'mangadex',
  name: 'MangaDex',
  badgeColor: '#f97316',
  description: 'Base global con filtros estrictos en español y selección automática del mejor scan',

  async browsePopular(page = 1): Promise<ProviderMangaResult[]> {
    const limit = 100;
    const offset = Math.max(0, (page - 1) * limit);
    const url =
      `${BASE_API}/manga?availableTranslatedLanguage[]=es&availableTranslatedLanguage[]=es-la` +
      `&order[followedCount]=desc&limit=${limit}&offset=${offset}` +
      `&includes[]=cover_art&includes[]=author&contentRating[]=safe&contentRating[]=suggestive`;

    const json = await httpGetJson(url, { timeoutMs: 15000 });
    return (json?.data || []).map(mapMangaDexItem);
  },

  async search(query: string, lang: 'es' | 'en' = 'es'): Promise<ProviderMangaResult[]> {
    const clean = normalizeSearchTitle(query);
    if (!clean) return [];

    const langFilter =
      lang === 'es'
        ? 'availableTranslatedLanguage[]=es&availableTranslatedLanguage[]=es-la'
        : 'availableTranslatedLanguage[]=en';

    const url =
      `${BASE_API}/manga?title=${encodeURIComponent(clean)}&${langFilter}` +
      `&order[relevance]=desc&limit=18&includes[]=cover_art&includes[]=author` +
      `&contentRating[]=safe&contentRating[]=suggestive`;

    const json = await httpGetJson(url, { timeoutMs: 15000 });
    const list: any[] = json?.data || [];

    // Prefer close matches first while keeping broader relevant results
    const mapped = list.map(mapMangaDexItem);
    mapped.sort((a, b) => {
      const matchA = isTitleMatch(a.title, clean) ? 1 : 0;
      const matchB = isTitleMatch(b.title, clean) ? 1 : 0;
      return matchB - matchA;
    });
    return mapped;
  },

  async getChapters(manga: ProviderMangaResult, lang: 'es' | 'en' = 'es'): Promise<ProviderChapter[]> {
    const langs = lang === 'es' ? ['es', 'es-la'] : ['en'];
    const rawChapters = await fetchAllMangaDexFeed(manga.id, langs, 1000);

    const bestByChapterNum = new Map<number, ProviderChapter>();

    for (const ch of rawChapters) {
      const chNum = parseFloat(ch.attributes?.chapter);
      if (isNaN(chNum)) continue;

      const score = scoreChapterCandidate(ch, lang);
      const existing = bestByChapterNum.get(chNum);
      if (!existing || score > (existing.qualityScore ?? -999)) {
        const groupRel = (ch.relationships || []).find((r: any) => r.type === 'scanlation_group');
        const volNum = ch.attributes?.volume ? parseFloat(ch.attributes.volume) : undefined;

        bestByChapterNum.set(chNum, {
          id: ch.id,
          providerId: 'mangadex',
          mangaId: manga.id,
          chapter: chNum,
          volume: volNum && !isNaN(volNum) ? volNum : undefined,
          title: ch.attributes?.title || `Capítulo ${chNum}`,
          pages: ch.attributes?.pages || 0,
          scanlationGroup: groupRel?.attributes?.name,
          qualityScore: score,
          language: lang,
        });
      }
    }

    return Array.from(bestByChapterNum.values()).sort((a, b) => a.chapter - b.chapter);
  },

  async getPageUrls(chapter: ProviderChapter): Promise<string[]> {
    const atHome = await httpGetJson(`${BASE_API}/at-home/server/${chapter.id}`, {
      timeoutMs: 15000,
    });

    const baseUrl: string = atHome?.baseUrl || '';
    const hash: string = atHome?.chapter?.hash || '';
    // Prioritize FULL ORIGINAL RESOLUTION (/data/) for maximum fidelity, fallback to dataSaver
    const originalFiles: string[] = atHome?.chapter?.data || [];
    const saverFiles: string[] = atHome?.chapter?.dataSaver || [];

    if (originalFiles.length > 0) {
      return originalFiles.map(file => `${baseUrl}/data/${hash}/${file}`);
    }
    return saverFiles.map(file => `${baseUrl}/data-saver/${hash}/${file}`);
  },
};
