// Longest person name, shared by employee create / edit and the sign-ups.
// Keep this file free of imports: it is read while other modules are still
// loading (zod limits), so it must never be part of an import cycle.
export const NAME_MAX_LENGTH = 100;
