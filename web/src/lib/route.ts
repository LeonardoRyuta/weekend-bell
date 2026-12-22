/** '#/market/7?pick=up' → ['market', '7']. The query belongs to the page (pickFromHash reads it), not the route. */
export function routeOf(hash: string): string[] {
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean);
}
