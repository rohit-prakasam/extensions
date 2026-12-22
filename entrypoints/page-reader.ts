import { createPageReader, type PageReader } from "@b-agent/core/page-reader";

declare global { var __mnmReader: PageReader | undefined }

// Runs in the extension's isolated world. The page cannot see or call it.
export default defineUnlistedScript(() => { globalThis.__mnmReader ??= createPageReader(); });
