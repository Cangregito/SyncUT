// Configuracion de Supabase para el modo LAN.
//
// El navegador nunca habla directo con Supabase: usa la ruta relativa `/sb`
// (NEXT_PUBLIC_SUPABASE_URL=/sb) y Next la reenvia a la API local
// (ver rewrites en next.config.ts). Asi la LAN solo ve el puerto de la app y
// la misma compilacion sirve para localhost o cualquier IP de la red.
//
// El servidor de Next si llega directo a la API por SUPABASE_INTERNAL_URL.

// Nombre fijo de la cookie de sesion. Por defecto @supabase/ssr la deriva del
// host de la URL, que es distinto en navegador (/sb sobre la IP) y servidor
// (127.0.0.1); sin un nombre comun el servidor no veria la sesion.
export const SUPABASE_AUTH_COOKIE = "sb-syncut-auth-token";

function resolveSupabaseUrl(configured: string): string {
  if (!configured.startsWith("/")) return configured.replace(/\/+$/, "");

  if (typeof window !== "undefined") {
    return `${window.location.origin}${configured.replace(/\/+$/, "")}`;
  }

  const internal = process.env.SUPABASE_INTERNAL_URL?.trim();
  if (!internal) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL es relativa: define SUPABASE_INTERNAL_URL para el servidor."
    );
  }
  return internal.replace(/\/+$/, "");
}

export function getSupabasePublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  return { url: resolveSupabaseUrl(url), anonKey };
}

export function hasSupabasePublicConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

// Las URLs firmadas que genera el servidor apuntan a SUPABASE_INTERNAL_URL,
// que el navegador de otro equipo no alcanza. Se reescriben a la ruta publica.
export function toPublicSupabaseUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  const internal = process.env.SUPABASE_INTERNAL_URL?.trim().replace(/\/+$/, "");
  if (!configured || !internal || !url.startsWith(internal)) return url;
  return `${configured}${url.slice(internal.length)}`;
}
