import { httpGetJson, httpGetText } from '../httpClient';
import { ChallengeRequiredError } from '../challengeManager';
import type { MangaProvider, ProviderChapter, ProviderMangaResult } from './types';

const BASE_URL = 'https://olympusbiblioteca.com';

function mapOlympusSeries(item: any): ProviderMangaResult {
  const coverUrl = item.cover || undefined;
  return {
    id: item.slug,
    providerId: 'olympus',
    providerName: 'Olympus',
    title: item.name || item.slug,
    author: 'Olympus Scanlation',
    description: item.summary || 'Manhwa / Comic en español disponible en Olympus Biblioteca.',
    coverUrl,
    category: 'manhwa',
    url: `${BASE_URL}/series/comic-${item.slug}`,
    chapterCount: item.chapter_count || undefined,
  };
}

/**
 * Extracts chapter page URLs from Olympus Nuxt HTML payload.
 */
function extractOlympusPagesFromHtml(html: string): string[] {
  const urls: string[] = [];

  // 1. Direct media CDN URLs inside HTML or __NUXT_DATA__ (excluding cover thumbnails)
  const cdnRegex = /https?:\\?\/\\?\/media\.imagesolymp\.xyz[^"'\\\s<>]+\.(?:webp|jpg|jpeg|png|avif)/gi;
  const cdnMatches = html.match(cdnRegex) || [];
  for (const raw of cdnMatches) {
    const clean = raw.replace(/\\\//g, '/');
    if (!clean.includes('/covers/') && !urls.includes(clean)) {
      urls.push(clean);
    }
  }
  if (urls.length > 0) return urls;

  // 2. Parse __NUXT_DATA__ array for "pages" entries
  const nuxtMatch = html.match(/id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (nuxtMatch) {
    try {
      const payload = JSON.parse(nuxtMatch[1]);
      if (Array.isArray(payload)) {
        for (const entry of payload) {
          if (typeof entry === 'string') {
            const cleaned = entry.replace(/\\u002F/gi, '/');
            if (
              /^https?:\/\/.+\.(?:webp|jpg|jpeg|png|avif)(?:\?.*)?$/i.test(cleaned) &&
              !cleaned.includes('/covers/') &&
              !urls.includes(cleaned)
            ) {
              urls.push(cleaned);
            }
          }
        }
      }
    } catch {}
  }

  return urls;
}

export const olympusProvider: MangaProvider = {
  id: 'olympus',
  name: 'Olympus',
  badgeColor: '#06b6d4',
  description: 'Manhwas, webtoons y cómics traducidos al español',

  async browsePopular(page = 1, promptOnChallenge = false): Promise<ProviderMangaResult[]> {
    const url = `${BASE_URL}/api/series?page=${page}&direction=desc&type=comic`;
    const json = await httpGetJson(url, {
      timeoutMs: 15000,
      promptOnChallenge,
      siteName: 'Olympus',
    });
    const list: any[] = json?.data?.series?.data || [];
    return list.map(mapOlympusSeries);
  },

  async search(query: string, _lang = 'es', promptOnChallenge = false): Promise<ProviderMangaResult[]> {
    const clean = query.trim();
    if (!clean) return [];
    const url = `${BASE_URL}/api/series?search=${encodeURIComponent(clean)}&type=comic`;
    const json = await httpGetJson(url, {
      timeoutMs: 15000,
      promptOnChallenge,
      siteName: 'Olympus',
    });
    const list: any[] = json?.data?.series?.data || [];
    return list.map(mapOlympusSeries);
  },

  async getChapters(manga: ProviderMangaResult, _lang = 'es', promptOnChallenge = false): Promise<ProviderChapter[]> {
    const allChapters = new Map<number, ProviderChapter>();
    let page = 1;
    let keepFetching = true;

    while (keepFetching && page <= 30) {
      const url = `${BASE_URL}/api/series/${encodeURIComponent(manga.id)}/chapters?page=${page}&direction=asc&type=comic`;
      const json = await httpGetJson(url, {
        timeoutMs: 15000,
        promptOnChallenge,
        siteName: 'Olympus',
      });

      const list: any[] = json?.data || [];
      if (list.length === 0) break;

      for (const ch of list) {
        const chNum = parseFloat(String(ch.name ?? '').replace(',', '.'));
        if (isNaN(chNum)) continue;
        if (!allChapters.has(chNum)) {
          allChapters.set(chNum, {
            id: String(ch.id),
            providerId: 'olympus',
            mangaId: manga.id,
            chapter: chNum,
            title: ch.title ? String(ch.title) : `Capítulo ${chNum}`,
            pages: 0,
            url: `${BASE_URL}/capitulo/${ch.id}/comic-${manga.id}`,
            referer: `${BASE_URL}/`,
            scanlationGroup: ch.team?.name || 'Olympus',
            qualityScore: 100,
            language: 'es',
          });
        }
      }

      const lastPage = json?.meta?.last_page || 1;
      if (page >= lastPage) {
        keepFetching = false;
      } else {
        page++;
      }
    }

    return Array.from(allChapters.values()).sort((a, b) => a.chapter - b.chapter);
  },

  async getPageUrls(chapter: ProviderChapter, promptOnChallenge = true): Promise<string[]> {
    const targetUrl = chapter.url || `${BASE_URL}/capitulo/${chapter.id}/comic-${chapter.mangaId}`;
    const html = await httpGetText(targetUrl, {
      timeoutMs: 18000,
      promptOnChallenge,
      siteName: 'Olympus',
    });

    const pages = extractOlympusPagesFromHtml(html);
    if (pages.length === 0) {
      // Check if Olympus served only placeholder /cp/cp-1.jpg requiring human browser session
      if (html.includes('/cp/cp-1.jpg') && promptOnChallenge) {
        throw new ChallengeRequiredError(targetUrl, 'Olympus');
      }
      throw new Error('No se encontraron imágenes para este capítulo en Olympus.');
    }

    return pages;
  },
};
