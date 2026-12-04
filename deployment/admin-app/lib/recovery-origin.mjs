export const ALLOWED_RECOVERY_ORIGINS = new Set([
  'https://app.zapiobra.com.br',
  'https://zapiobra-admin.vercel.app',
]);

export function resolveRecoveryOrigin(request) {
  try {
    const requestOrigin = new URL(request.url).origin;
    const headerOrigin = request.headers.get('origin');
    if (!ALLOWED_RECOVERY_ORIGINS.has(requestOrigin)) return null;
    if (headerOrigin !== requestOrigin) return null;
    return requestOrigin;
  } catch {
    return null;
  }
}
