// Les tuiles passent par le processus principal : la clé CARTO n'atteint jamais le renderer.
import { net, protocol } from 'electron';
import { cartoTileUrl } from './geo/carto';
import { type SecretVault, VAULT_KEYS } from './security/vault';

/** À appeler avant `app.whenReady()`. */
export function registerCartoScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'carto', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

export function handleCartoTiles(vault: Pick<SecretVault, 'getSecret'>): void {
  protocol.handle('carto', async (request) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'image/png' };
    const key = vault.getSecret(VAULT_KEYS.CARTO_API_KEY);
    const url = key ? cartoTileUrl(request.url, key) : null;
    // Sans clé, aucune requête : le fond reste uni au lieu d'afficher le filigrane CARTO.
    if (!url) return new Response(null, { status: 404, headers });
    try {
      const res = await net.fetch(url);
      return new Response(res.body, { status: res.status, headers });
    } catch {
      return new Response(null, { status: 502, headers });
    }
  });
}
