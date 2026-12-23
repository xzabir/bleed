// Getting the print off the press and onto disk.
//
// Two small functions: hand them a filename and some text, or a filename
// and a Blob (a PNG pull, a PDF spec sheet), and the browser saves it.
// They do the object-URL dance in one place so callers never leak one,
// and they tidy the filename first — a preset named "../../etc/passwd"
// or "riso: poster?.json" should land in Downloads with a name the
// filesystem will accept, not fail quietly.
//
// These need a browser. Called from Node or during server rendering they
// throw a plain error saying so, rather than pretending a file was saved.

const MAX_FILENAME_LENGTH = 180;

/**
 * Make a filename safe to save: no path separators, no characters the
 * common filesystems refuse, no leading dots, and short enough to keep.
 * The extension survives truncation. Falls back when nothing usable is
 * left, so a download is never nameless.
 */
export function sanitizeFilename(
  filename: string,
  fallback = 'bleed-download',
): string {
  const cleaned = filename
    .replace(/[\\/:*?"<>|]/g, '-')
    // Control characters, including the ones a stray paste brings along.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[\s.-]+/, '')
    .replace(/[\s.]+$/, '')
    .trim();

  if (cleaned === '') return fallback;
  if (cleaned.length <= MAX_FILENAME_LENGTH) return cleaned;

  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : '';
  const stem = cleaned.slice(0, MAX_FILENAME_LENGTH - extension.length).trimEnd();
  return `${stem}${extension}`;
}

function requireBrowser(): { document: Document; url: typeof URL } {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error(
      'downloadText/downloadBlob need a browser — there is no document to save a file from here',
    );
  }
  return { document, url: URL };
}

/** Save a Blob as a file download, under a tidied filename. */
export function downloadBlob(filename: string, blob: Blob): void {
  if (typeof Blob === 'undefined' || !(blob instanceof Blob)) {
    throw new TypeError('downloadBlob expects a Blob');
  }
  const { document: doc, url } = requireBrowser();
  const objectUrl = url.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = objectUrl;
  anchor.download = sanitizeFilename(filename);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  doc.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Revoke on the next tick: revoking synchronously can cancel the
    // download in some browsers before it has read the blob.
    setTimeout(() => url.revokeObjectURL(objectUrl), 0);
  }
}

/**
 * Save text as a file download — a preset, a spec sheet, a shader.
 * Defaults to plain text; pass a MIME type for JSON or HTML.
 */
export function downloadText(
  filename: string,
  text: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  if (typeof text !== 'string') {
    throw new TypeError('downloadText expects a string');
  }
  downloadBlob(filename, new Blob([text], { type: mimeType }));
}
