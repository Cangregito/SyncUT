// URL publica de la app, usada en los enlaces de correo de Auth (confirmar
// cuenta, recuperar contrasena, invitaciones).
//
// En modo LAN no se fija NEXT_PUBLIC_APP_URL en la compilacion: el navegador
// usa el origen desde el que se abrio la app y el servidor usa SYNCUT_APP_URL,
// que el script de arranque llena con la IP actual del equipo.
export function getPublicAppUrl(): string {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();

  if (configuredUrl) {
    return configuredUrl.replace(/\/+$/, "");
  }

  if (typeof window !== "undefined") {
    return window.location.origin;
  }

  const serverUrl = process.env.SYNCUT_APP_URL?.trim();

  if (serverUrl) {
    return serverUrl.replace(/\/+$/, "");
  }

  return "http://localhost:3000";
}

export function getAuthRedirectUrl(path = "/auth/callback"): string {
  return `${getPublicAppUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}
