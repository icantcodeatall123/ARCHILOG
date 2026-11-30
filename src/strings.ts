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
  shell: {
    placeholderTitle: "Your architecture library",
    placeholderBody:
      "Archilog indexes the images already in your folders. It reads them and never changes, moves, or renames them.",
    browserMode: "Browser mode · mock data",
  },
} as const;
