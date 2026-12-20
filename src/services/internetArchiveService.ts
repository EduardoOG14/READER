import type { CatalogItem } from './catalog/types';
import { httpGetBlob, httpGetJson } from './httpClient';

interface InternetArchiveDoc {
  identifier: string;
  title?: string | string[];
  creator?: string | string[];
  description?: string | string[];
  year?: string | number | Array<string | number>;
  subject?: string | string[];
  downloads?: number;
}

interface InternetArchiveFileEntry {
  name: string;
  format?: string;
  source?: string;
  size?: string | number;
  private?: string | boolean;
}

const COVER_PALETTES = [
  { from: '#1e3a5f', to: '#0f172a', accent: '#60a5fa' },
  { from: '#3f2e26', to: '#1c1917', accent: '#d97706' },
  { from: '#14532d', to: '#052e16', accent: '#4ade80' },
  { from: '#4c1d95', to: '#1e1b4b', accent: '#a78bfa' },
  { from: '#7c2d12', to: '#290d05', accent: '#fb923c' },
  { from: '#334155', to: '#0f172a', accent: '#94a3b8' },
];

const epubUrlCache = new Map<string, string>();

function firstString(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val.trim() || fallback;
  if (Array.isArray(val) && val.length > 0) {
    const found = val.find(v => typeof v === 'string' && v.trim().length > 0);
    if (typeof found === 'string') return found.trim();
  }
  if (typeof val === 'number') return String(val);
  return fallback;
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Resolves a public downloadable .epub file URL from an Internet Archive item's metadata.
 */
export async function resolveInternetArchiveEpubUrl(identifier: string): Promise<string> {
  const cached = epubUrlCache.get(identifier);
  if (cached) return cached;

  const metaUrl = `https://archive.org/metadata/${encodeURIComponent(identifier)}/files`;
  const json = await httpGetJson(metaUrl, { timeoutMs: 12000 });
  const files: InternetArchiveFileEntry[] = Array.isArray(json?.result) ? json.result : [];

  const epubs = files.filter(f => {
    const name = (f.name || '').toLowerCase();
    const isPrivate = f.private === true || f.private === 'true';
    const sizeNum = typeof f.size === 'string' ? parseInt(f.size, 10) : Number(f.size || 0);
    return !isPrivate && name.endsWith('.epub') && (Number.isNaN(sizeNum) || sizeNum === 0 || sizeNum >= 4000);
  });

  if (epubs.length === 0) {
    throw new Error(`El libro "${identifier}" no tiene archivo EPUB público disponible en Internet Archive.`);
  }

  // Prefer non-derivative original or clean .epub
  const preferred =
    epubs.find(f => f.source === 'original') ||
    epubs.find(f => !f.name.toLowerCase().includes('_daisy')) ||
    epubs[0];

  const encodedName = preferred.name
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');
  const resolved = `https://archive.org/download/${encodeURIComponent(identifier)}/${encodedName}`;
  epubUrlCache.set(identifier, resolved);
  return resolved;
}

function convertArchiveDocToCatalogItem(doc: InternetArchiveDoc): CatalogItem | null {
  const id = doc.identifier?.trim();
  if (!id) return null;

  const title = stripHtmlTags(firstString(doc.title, id)).slice(0, 140);
  if (!title) return null;

  const author = stripHtmlTags(firstString(doc.creator, 'Dominio Público')) || 'Dominio Público';
  const rawDesc = stripHtmlTags(firstString(doc.description, ''));
  const description =
    rawDesc.length > 24
      ? rawDesc.slice(0, 420)
      : `Edición digital en español de «${title}» (${author}) preservada en Internet Archive en formato EPUB completo.`;

  const genre = stripHtmlTags(firstString(doc.subject, 'Biblioteca Histórica / Literatura')) || 'Literatura';
  const rawYear = parseInt(firstString(doc.year, '1900'), 10);
  const year = Number.isFinite(rawYear) && rawYear > 500 && rawYear <= 2026 ? rawYear : undefined;

  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = id.charCodeAt(i) + ((hash << 5) - hash);
  }
  const grad = COVER_PALETTES[Math.abs(hash) % COVER_PALETTES.length];
  const coverUrl = `https://archive.org/services/img/${encodeURIComponent(id)}`;

  return {
    id: `cat-ia-${id}`,
    title,
    author,
    category: 'libros',
    format: 'epub',
    genre,
    totalPages: Math.max(80, Math.min(480, Math.round((doc.downloads || 120) / 10))),
    year,
    description,
    coverGradient: grad,
    badgeText: 'LIBRO COMPLETO EN ESPAÑOL',
    coverUrl,
    iaIdentifier: id,
    sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
    createFile: async onProgress => {
      onProgress?.('Localizando EPUB en Internet Archive...', 15);
      const epubUrl = await resolveInternetArchiveEpubUrl(id);
      onProgress?.('Descargando libro completo (EPUB)...', 45);
      const blob = await httpGetBlob(epubUrl, { timeoutMs: 45000 });
      if (!blob || blob.size < 4000) {
        throw new Error(`No se pudo descargar el EPUB completo para «${title}».`);
      }
      onProgress?.('Libro recibido, preparando lectura...', 90);
      return new File([blob], `${title}.epub`, { type: 'application/epub+zip' });
    },
  };
}

class InternetArchiveService {
  private cache = new Map<string, CatalogItem[]>();

  /**
   * Fetches unrestricted Spanish EPUB books from Internet Archive sorted by popularity.
   */
  public async getSpanishArchiveBooks(page = 1, rows = 40): Promise<{ books: CatalogItem[]; total: number }> {
    const cacheKey = `ia_es_p${page}_r${rows}`;
    if (this.cache.has(cacheKey)) {
      return { books: this.cache.get(cacheKey)!, total: 5000 };
    }

    try {
      const q =
        'mediatype:texts AND (language:spa OR language:Spanish) AND format:EPUB' +
        ' -access-restricted-item:true -collection:inlibrary -collection:printdisabled';
      const url =
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}` +
        `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=year&fl[]=subject&fl[]=downloads` +
        `&sort[]=downloads+desc&rows=${rows}&page=${page}&output=json`;

      const json = await httpGetJson(url, { timeoutMs: 15000 });
      const docs: InternetArchiveDoc[] = json?.response?.docs || [];
      const books = docs
        .map(convertArchiveDocToCatalogItem)
        .filter((b): b is CatalogItem => b !== null);

      this.cache.set(cacheKey, books);
      return { books, total: Number(json?.response?.numFound || books.length) };
    } catch (e) {
      console.warn('[InternetArchiveService] Error fetching Spanish books:', e);
      return { books: [], total: 0 };
    }
  }

  /**
   * Searches unrestricted Spanish EPUB books on Internet Archive.
   */
  public async searchSpanishArchiveBooks(query: string, rows = 30): Promise<CatalogItem[]> {
    const clean = query.trim().replace(/[()"{}[\]^~*?\\:]/g, ' ');
    if (!clean) return [];

    const cacheKey = `ia_search_${clean.toLowerCase()}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey)!;
    }

    try {
      const q =
        `mediatype:texts AND (language:spa OR language:Spanish) AND format:EPUB` +
        ` -access-restricted-item:true -collection:inlibrary -collection:printdisabled` +
        ` AND (title:(${clean}) OR creator:(${clean}))`;
      const url =
        `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}` +
        `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=description&fl[]=year&fl[]=subject&fl[]=downloads` +
        `&sort[]=downloads+desc&rows=${rows}&page=1&output=json`;

      const json = await httpGetJson(url, { timeoutMs: 15000 });
      const docs: InternetArchiveDoc[] = json?.response?.docs || [];
      const books = docs
        .map(convertArchiveDocToCatalogItem)
        .filter((b): b is CatalogItem => b !== null);

      this.cache.set(cacheKey, books);
      return books;
    } catch (e) {
      console.warn('[InternetArchiveService] Search error:', e);
      return [];
    }
  }
}

export const internetArchiveService = new InternetArchiveService();
