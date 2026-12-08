import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

// API de Supabase local (Docker). Solo este proceso la alcanza; la LAN entra
// por la app y el tunel /sb de abajo.
const supabaseInternalUrl = (process.env.SUPABASE_INTERNAL_URL ?? "http://127.0.0.1:44321").replace(/\/+$/, "");

// Servicios de Supabase que usa el navegador. Lo demas que publica la API
// local (/mcp, /pg, /analytics, /pooler, /functions) queda fuera a proposito:
// /mcp y /pg dan acceso administrativo a la base sin pedir credenciales.
const tunneledServices = ["auth", "rest", "storage", "realtime"];

// IPv4 de este equipo, para usar `next dev` desde otros equipos de la red.
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((entry) => entry && entry.family === "IPv4" && !entry.internal)
    .map((entry) => entry!.address);
}

const nextConfig: NextConfig = {
  allowedDevOrigins: lanAddresses(),
  async rewrites() {
    return tunneledServices.map((service) => ({
      source: `/sb/${service}/v1/:path*`,
      destination: `${supabaseInternalUrl}/${service}/v1/:path*`,
    }));
  },
  experimental: {
    serverActions: {
      // La respuesta del alumno a "requiere informacion" adjunta evidencia por
      // Server Action. El limite por defecto es 1 MB: un PDF escaneado no cabia
      // y la accion fallaba con un error opaco. Alineado con el maximo del
      // formulario de nueva solicitud.
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
