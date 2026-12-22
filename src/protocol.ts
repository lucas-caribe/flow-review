// The page <-> worker contract, declared once: ui/ and src/worker.ts both read it.
export {}

/** What `review.openTab` answers. */
export type OpenTabResult = { opened: true; workspaceId: string }
