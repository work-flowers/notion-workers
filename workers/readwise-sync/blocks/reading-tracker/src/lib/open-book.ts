import { createContext, useContext } from 'react';

/** Opens a book's Notion page. Supplied by index.tsx, so the components never touch the Notion bridge. */
export const OpenBook = createContext<(pageId: string) => void>(() => {});
export const useOpenBook = () => useContext(OpenBook);
