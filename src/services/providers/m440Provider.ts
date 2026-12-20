import { httpGetJson, httpGetText } from '../httpClient';
import type { MangaProvider, ProviderChapter, ProviderMangaResult } from './types';

const BASE_URL = 'https://m440.in';

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseM440SearchItems(items: any[]): ProviderMangaResult[] {
  const results: ProviderMangaResult[] = [];
  for (const item of items) {
    const labelHtml = String(item.label || '');
    const hrefMatch = labelHtml.match(/href="([^"]*\/manga\/([^/"']+))"/i);
    const imgMatch = labelHtml.match(/src="([^"]+)"/i);
    if (!hrefMatch) continue;

    const fullUrl = hrefMatch[1].startsWith('http') ? hrefMatch[1] : `${BASE_URL}${hrefMatch[1]}`;
    const slug = hrefMatch[2];
    const coverUrl = imgMatch
      ? imgMatch[1].replace('cover_thumb.jpg', 'cover_250x350.jpg')
      : `${BASE_URL}/uploads/manga/${slug}/cover/cover_250x350.jpg`;

    results.push({
      id: slug,
      providerId: 'm440',
      providerName: 'M440 (Mangas.in)',
      title: decodeHtmlEntities(String(item.value || slug)),
      author: 'Mangas.in',
      description: 'Manga disponible en español en Mangas.in (M440).',
      coverUrl,
      category: 'manga',
      url: fullUrl,
    });
  }
  return results;
}

/**
 * Extracts chapters array from M440 manga HTML page.
 * M440 embeds chapter objects containing `number`, `slug`, `name`, `volume` in inline script tags.
 */
function parseM440ChaptersFromHtml(html: string, mangaSlug: string): ProviderChapter[] {
  const chaptersMap = new Map<number, ProviderChapter>();

  // 1. Try extracting embedded JSON arrays with "number" and "slug"
  const arrayMatches = html.match(/\[\s*\{[^\n;]*?"slug"\s*:\s*"[^"]+"[^\n;]*?"number"\s*:\s*"[^"]+"[^\n;]*?\}\s*\]/g) || [];
  for (const arrStr of arrayMatches) {
    try {
      const parsed = JSON.parse(arrStr);
      if (!Array.isArray(parsed)) continue;
      for (const ch of parsed) {
        const chNum = parseFloat(String(ch.number ?? '').replace(',', '.'));
        if (isNaN(chNum) || !ch.slug) continue;
        if (!chaptersMap.has(chNum)) {
          const vol = ch.volume ? parseFloat(String(ch.volume)) : undefined;
          chaptersMap.set(chNum, {
            id: String(ch.slug),
            providerId: 'm440',
            mangaId: mangaSlug,
            chapter: chNum,
            volume: vol && !isNaN(vol) ? vol : undefined,
            title: ch.name ? String(ch.name) : `Capítulo ${chNum}`,
            pages: 0,
            url: `${BASE_URL}/manga/${mangaSlug}/${ch.slug}`,
            referer: `${BASE_URL}/manga/${mangaSlug}`,
            scanlationGroup: 'M440',
            qualityScore: 95,
            language: 'es',
          });
        }
      }
    } catch {}
  }

  // 2. Fallback: extract direct chapter links like href="naruto/1-j462y"
  if (chaptersMap.size === 0) {
    const linkRegex = new RegExp(`href="(?:https?:\\/\\/m440\\.in\\/manga\\/)?${mangaSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"']+)"[^>]*>([^<]*)<`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = linkRegex.exec(html)) !== null) {
      const chSlug = m[1];
      const text = m[2].trim();
      const numMatch = chSlug.match(/^(\d+(?:\.\d+)?)/) || text.match(/(\d+(?:\.\d+)?)/);
      if (!numMatch) continue;
      const chNum = parseFloat(numMatch[1]);
      if (isNaN(chNum)) continue;
      if (!chaptersMap.has(chNum)) {
        chaptersMap.set(chNum, {
          id: chSlug,
          providerId: 'm440',
          mangaId: mangaSlug,
          chapter: chNum,
          title: text || `Capítulo ${chNum}`,
          pages: 0,
          url: `${BASE_URL}/manga/${mangaSlug}/${chSlug}`,
          referer: `${BASE_URL}/manga/${mangaSlug}`,
          scanlationGroup: 'M440',
          qualityScore: 90,
          language: 'es',
        });
      }
    }
  }

  return Array.from(chaptersMap.values()).sort((a, b) => a.chapter - b.chapter);
}

export const m440Provider: MangaProvider = {
  id: 'm440',
  name: 'M440 (Mangas.in)',
  badgeColor: '#ec4899',
  description: 'Amplio catálogo clásico y moderno de manga en español',

  async browsePopular(page = 1, promptOnChallenge = true): Promise<ProviderMangaResult[]> {
    const targetUrl = page <= 1 ? `${BASE_URL}/` : `${BASE_URL}/latest-release?page=${page}`;
    const html = await httpGetText(targetUrl, {
      timeoutMs: 15000,
      promptOnChallenge,
      siteName: 'M440 (Mangas.in)',
    });

    const results: ProviderMangaResult[] = [];
    const seen = new Set<string>();
    const cardRegex = /href="https?:\/\/m440\.in\/manga\/([a-z0-9-]+)"[^>]*>[\s\S]{0,450}?<img[^>]+(?:data-src|src)="([^"]+)"[^>]*alt="([^"]+)"/gi;
    let m: RegExpExecArray | null;
    while ((m = cardRegex.exec(html)) !== null && results.length < 120) {
      const slug = m[1];
      if (seen.has(slug)) continue;
      seen.add(slug);
      results.push({
        id: slug,
        providerId: 'm440',
        providerName: 'M440 (Mangas.in)',
        title: decodeHtmlEntities(m[3].trim()),
        author: 'Mangas.in',
        description: 'Manga disponible en español en Mangas.in (M440).',
        coverUrl: m[2].startsWith('http') ? m[2] : `${BASE_URL}${m[2]}`,
        category: 'manga',
        url: `${BASE_URL}/manga/${slug}`,
      });
    }
    return results;
  },

  async search(query: string, _lang = 'es', promptOnChallenge = false): Promise<ProviderMangaResult[]> {
    const clean = query.trim();
    if (!clean) return [];
    const url = `${BASE_URL}/search?q=${encodeURIComponent(clean)}`;
    const json = await httpGetJson<any[]>(url, {
      timeoutMs: 12000,
      promptOnChallenge,
      siteName: 'M440 (Mangas.in)',
    });
    if (!Array.isArray(json)) return [];
    return parseM440SearchItems(json);
  },

  async getChapters(manga: ProviderMangaResult, _lang = 'es', promptOnChallenge = true): Promise<ProviderChapter[]> {
    const url = manga.url || `${BASE_URL}/manga/${manga.id}`;
    const html = await httpGetText(url, {
      timeoutMs: 15000,
      promptOnChallenge,
      siteName: 'M440 (Mangas.in)',
    });
    return parseM440ChaptersFromHtml(html, manga.id);
  },

  async getPageUrls(chapter: ProviderChapter, promptOnChallenge = true): Promise<string[]> {
    const url = chapter.url || `${BASE_URL}/manga/${chapter.mangaId}/${chapter.id}`;
    const html = await httpGetText(url, {
      timeoutMs: 15000,
      promptOnChallenge,
      siteName: 'M440 (Mangas.in)',
    });

    const pages: string[] = [];
    const imgRegex = /https?:\/\/[^"'\s<>]+\/uploads\/manga\/[^"'\s<>]+\/chapters\/[^"'\s<>]+\.(?:jpg|jpeg|png|webp|avif)/gi;
    const matches = html.match(imgRegex) || [];
    for (const imgUrl of matches) {
      if (!pages.includes(imgUrl)) {
        pages.push(imgUrl);
      }
    }

    if (pages.length === 0) {
      // Fallback: data-src or src with /uploads/manga/ excluding cover
      const attrRegex = /(?:data-src|src)="([^"]*\/uploads\/manga\/[^"]+\.(?:jpg|jpeg|png|webp|avif))"/gi;
      let m: RegExpExecArray | null;
      while ((m = attrRegex.exec(html)) !== null) {
        const candidate = m[1].startsWith('http') ? m[1] : `${BASE_URL}${m[1]}`;
        if (!candidate.includes('/cover/') && !pages.includes(candidate)) {
          pages.push(candidate);
        }
      }
    }

    return pages;
  },
};
