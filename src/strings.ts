/**
 * All UI text lives here. Components import from this module and never hard-code copy.
 * Uppercase is applied with the `caps` class, so strings stay in natural case.
 */
export const APP_NAME = "Archilog";

export const strings = {
  app: {
    name: APP_NAME,
  },
  titleBar: {
    minimize: "Minimize",
    maximize: "Maximize",
    restore: "Restore",
    close: "Close",
  },
  errors: {
    notFound: (entity: string) => `This ${entity} no longer exists.`,
    fileMissing: (path: string) => `The file is missing: ${path}`,
    rootOffline: (root: string) => `${root} is offline. Connect the drive and try again.`,
    nothingToUndo: "Nothing to undo.",
    undoConflict: "Can't undo: the library changed since then.",
    database: (m: string) => `Database error: ${m}`,
    io: (m: string) => `File error: ${m}`,
    internal: (m: string) => `Something went wrong: ${m}`,
  },
  shell: {
    placeholderTitle: "Your architecture library",
    placeholderBody:
      "Archilog indexes the images already in your folders. It reads them and never changes, moves, or renames them.",
    browserMode: "Browser mode · mock data",
  },
} as const;
