// Forme documentée : https://carto.com/basemaps/apikey/ et README de CartoDB/basemap-styles.
// Seules les tuiles attendues reçoivent la clé : le renderer ne choisit ni l'hôte ni le chemin.
export function cartoTileUrl(requestUrl: string, key: string): string | null {
  const match = /^carto:\/\/tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(requestUrl);
  if (!match) return null;
  const [, z, x, y] = match;
  const subdomain = 'abcd'[(Number(x) + Number(y)) % 4];
  return `https://${subdomain}.basemaps.cartocdn.com/light_all/${z}/${x}/${y}@2x.png?key=${encodeURIComponent(key)}`;
}
