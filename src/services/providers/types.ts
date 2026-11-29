export type ProviderId = 'mangadex' | 'olympus' | 'm440';

export interface ProviderMangaResult {
  id: string;
  providerId: ProviderId;
  providerName: string;
  title: string;
  author?: string;
  description?: string;
  coverUrl?: string;
  category: 'manga' | 'manhwa' | 'romance';
  url?: string;
  year?: number;
  chapterCount?: number;
  genres?: string[];
}

export interface ProviderChapter {
  id: string;
  providerId: ProviderId;
  mangaId: string;
  chapter: number;
  volume?: number;
  title?: string;
  pages: number;
  url?: string;
  referer?: string;
  scanlationGroup?: string;
  qualityScore?: number;
  language: 'es' | 'en';
}

export interface MangaProvider {
  id: ProviderId;
  name: string;
  badgeColor: string;
  description: string;
  browsePopular(page?: number, promptOnChallenge?: boolean): Promise<ProviderMangaResult[]>;
  search(query: string, lang?: 'es' | 'en', promptOnChallenge?: boolean): Promise<ProviderMangaResult[]>;
  getChapters(
    manga: ProviderMangaResult,
    lang?: 'es' | 'en',
    promptOnChallenge?: boolean
  ): Promise<ProviderChapter[]>;
  getPageUrls(chapter: ProviderChapter, promptOnChallenge?: boolean): Promise<string[]>;
}
