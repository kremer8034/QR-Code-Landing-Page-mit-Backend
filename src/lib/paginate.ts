const PAGE = 1000; // Supabase returns at most 1000 rows per request

/** Reads all rows of a query page by page. The query needs a stable, unique order. */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  maxRows = 100_000,
): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < maxRows) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    const chunk = (data as T[]) ?? [];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return rows;
}
