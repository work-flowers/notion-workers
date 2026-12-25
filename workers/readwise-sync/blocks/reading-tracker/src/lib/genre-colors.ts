import type { Genre } from '@/lib/reading';

// Fill colour and the text colour that stays readable on it. Kept apart from colors.ts, which marks highlight sources.
export const GENRE_COLORS: Record<Genre, { fill: string; text: string }> = {
  'Sci-fi & fantasy': { fill: '#7653ff', text: '#ffffff' },
  'Business & economics': { fill: '#f2a900', text: '#0d1130' },
  'Tech & AI': { fill: '#18b6c9', text: '#0d1130' },
  'Fiction & poetry': { fill: '#ff6f61', text: '#0d1130' },
  'Memoir & biography': { fill: '#3fae6b', text: '#0d1130' },
  'Mind & science': { fill: '#ef7fb2', text: '#0d1130' },
  'History & politics': { fill: '#c8443c', text: '#ffffff' },
  'Culture & essays': { fill: '#4f8df5', text: '#0d1130' },
};

const UNCLASSIFIED = { fill: '#6f7296', text: '#ffffff' };

export const genreName = (genre: Genre | null) => genre ?? 'Unclassified';
export const genreColor = (genre: Genre | null) => genre ? GENRE_COLORS[genre] : UNCLASSIFIED;
