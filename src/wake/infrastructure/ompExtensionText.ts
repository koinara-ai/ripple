// The OMP extension's source, embedded at build time so every binary installs the extension of its
// own release (ADR 0043, as ADR 0007 embeds the skill). Bun inlines the file's text into the
// compiled executable; TypeScript types the import as the module, so it is read as the text it is.
import embeddedExtension from './adapters/omp/ripple' with { type: 'text' };

export const ompExtensionText = embeddedExtension as unknown as string;
