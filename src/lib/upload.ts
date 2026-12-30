import { shortId } from './ids';

/** File formats accepted for upload. The type is read from the file's content, never from the client. */
export type FileKind = 'pdf' | 'png' | 'jpeg' | 'gif' | 'webp' | 'svg';

const MIME: Record<FileKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/** Formats that may be served from the app's own origin (no SVG: it can carry scripts). */
export const CONTENT_MIMES = new Set([MIME.pdf, MIME.png, MIME.jpeg, MIME.gif, MIME.webp]);

export const RASTER: FileKind[] = ['png', 'jpeg', 'gif', 'webp'];

function detect(bytes: Uint8Array): FileKind | null {
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1');
  if (head.startsWith('%PDF-')) return 'pdf';
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (head.startsWith('\xff\xd8\xff')) return 'jpeg';
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp';
  if (/^\s*(?:\xef\xbb\xbf)?\s*<(\?xml|!--|!DOCTYPE svg|svg)/i.test(head) && /<svg[\s>]/i.test(Buffer.from(bytes).toString('latin1'))) {
    return 'svg';
  }
  return null;
}

export interface CheckedFile {
  bytes: Uint8Array;
  mime: string;
  /** Random name with an extension matching the real format. */
  name: string;
}

/** Returns null when no file was sent or its content is not one of the `allowed` formats. */
export async function checkUpload(file: FormDataEntryValue | null, allowed: FileKind[]): Promise<CheckedFile | null> {
  if (!hasFile(file)) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = detect(bytes);
  if (!kind || !allowed.includes(kind)) return null;
  return { bytes, mime: MIME[kind], name: `${shortId(16)}.${kind === 'jpeg' ? 'jpg' : kind}` };
}

export function hasFile(file: FormDataEntryValue | null): file is File {
  return file instanceof File && file.size > 0;
}
