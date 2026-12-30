const PREFIX = '/api/files/';

/** Address of a public file (logo or own symbol). */
export function fileUrl(bucket: 'branding' | 'icons', path: string): string {
  return `${PREFIX}${bucket}/${encodeURIComponent(path)}`;
}

/** File name of a logo stored in the app, or null for any other address. */
export function logoPath(url: string | null): string | null {
  const prefix = `${PREFIX}branding/`;
  return url?.startsWith(prefix) ? decodeURIComponent(url.slice(prefix.length)) : null;
}
