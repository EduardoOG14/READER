import type { CatalogItem } from './types';
import booksListRaw from './booksList.json';
import { findVerifiedGutenbergId, generateBookFile } from './generators';

interface RawBookEntry {
  id: string;
  title: string;
  author: string;
  year: number;
  pages: number;
  genre: string;
  desc: string;
}

const rawList = booksListRaw as RawBookEntry[];

// Keep ONLY books with a verified 100% downloadable full EPUB on Project Gutenberg
export const BOOKS_CATALOG: CatalogItem[] = rawList
  .map(entry => {
    const gutId = findVerifiedGutenbergId(entry.title);
    if (!gutId) return null;
    const epubUrl = `https://www.gutenberg.org/ebooks/${gutId}.epub3.images`;
    const item: CatalogItem = {
      id: entry.id,
      title: entry.title,
      author: entry.author,
      category: 'libros',
      format: 'epub',
      genre: entry.genre,
      totalPages: entry.pages,
      year: entry.year,
      description: entry.desc,
      coverGradient: { from: '#1e1b4b', to: '#0f172a', accent: '#1F3FB0' },
      badgeText: 'LIBRO COMPLETO EN ESPAÑOL',
      gutenbergId: gutId,
      epubUrl,
      coverUrl: `https://www.gutenberg.org/cache/epub/${gutId}/pg${gutId}.cover.medium.jpg`,
      createFile: () => generateBookFile(entry.title, entry.author, undefined, gutId),
    };
    return item;
  })
  .filter((x): x is CatalogItem => x !== null);
