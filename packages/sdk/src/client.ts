/**
 * Cliente Centralizado de Supabase para Componentes del Lado del Cliente
 * Este es el punto único de conexión para todas las operaciones de BD
 * 
 * @usage
 * import { createSupabaseBrowserClient } from '@plataforma/sdk';
 * const supabase = createSupabaseBrowserClient();
 * const { data, error } = await supabase.from('profiles').select('*');
 */

import { createBrowserClient } from '@supabase/ssr';
import type { Database } from '@plataforma/types';

const getPublicSupabaseConfig = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'Supabase no está configurado. Define NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY.'
    );
  }

  // En modo LAN la URL es relativa (/sb) y Next la reenvia a Supabase; en el
  // navegador se completa con el origen desde el que el usuario abrio la app.
  // Durante el render en servidor de un componente cliente no hay `window`:
  // ahi se usa la direccion interna de la API.
  let resolved = url;
  if (url.startsWith('/')) {
    resolved =
      typeof window !== 'undefined'
        ? `${window.location.origin}${url.replace(/\/+$/, '')}`
        : (process.env.SUPABASE_INTERNAL_URL ?? 'http://127.0.0.1:44321').replace(/\/+$/, '');
  }

  return { url: resolved, anonKey };
};

// Debe coincidir con SUPABASE_AUTH_COOKIE de apps/web/lib/supabase/config.ts:
// navegador y servidor comparten la sesion por esta cookie.
const SUPABASE_AUTH_COOKIE = 'sb-syncut-auth-token';

export const createSupabaseBrowserClient = () => {
  const { url, anonKey } = getPublicSupabaseConfig();
  return createBrowserClient<Database>(url, anonKey, {
    cookieOptions: { name: SUPABASE_AUTH_COOKIE },
  });
};

/**
 * Función auxiliar para inicializar auth en el cliente
 */
export const getSupabaseAuth = () => {
  const client = createSupabaseBrowserClient();
  return client.auth;
};

/**
 * Función auxiliar para queries de datos
 */
export const getSupabaseData = () => {
  const client = createSupabaseBrowserClient();
  return client;
};
