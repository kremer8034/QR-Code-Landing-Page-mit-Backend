const PREFIX = '/api/files/';

// Hostinger's CDN re-encodes addresses ending in an image extension and drops the
// security headers on the way, so "x.svg" is addressed as "x~svg".
const encodeName = (path: string) => encodeURIComponent(path.replace(/\.(\w+)$/, '~$1'));

/** Reverses the address form of a file name; plain names are returned unchanged. */
export const decodeName = (name: string) => name.replace(/~(\w+)$/, '.$1');

/** Address of a public file (logo or own symbol). */
export function fileUrl(bucket: 'branding' | 'icons', path: string): string {
  return `${PREFIX}${bucket}/${encodeName(path)}`;
}

/** File name of a logo stored in the app, or null for any other address. */
export function logoPath(url: string | null): string | null {
  const prefix = `${PREFIX}branding/`;
  return url?.startsWith(prefix) ? decodeName(decodeURIComponent(url.slice(prefix.length))) : null;
}
