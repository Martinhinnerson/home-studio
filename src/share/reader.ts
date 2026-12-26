// The reader for what leaves the editor (a shared view, a model file): it refuses private files.
import type { ReadFile } from '../io/contracts.ts';
import { cleanPath, isCredentialPath, isPrivateName, safeRelativePath } from '../io/project-deps.ts';

/** A model the house names: never a private file, never one outside the house's folder. `library` reads "library:…". */
export function shareReader(read: ReadFile, library: ReadFile): ReadFile {
  return (p) => {
    if (!p.startsWith('library:')) {
      const path = cleanPath(p);
      if (p.startsWith('/') || !safeRelativePath(path) || isPrivateName(path) || isCredentialPath(path)) return Promise.reject(new Error(`${path} is private or outside the house's folder`));
      return read(p);
    }
    return library(p);
  };
}
