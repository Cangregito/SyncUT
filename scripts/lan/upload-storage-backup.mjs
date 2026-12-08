// Sube al Storage local los archivos descargados de la nube.
//
// Uso (desde la raiz del repo, con Supabase local arriba):
//   node scripts/lan/upload-storage-backup.mjs <carpeta-storage>
//
// <carpeta-storage> contiene <bucket>/<ruta del objeto>, tal como la deja la
// descarga del respaldo. Los registros de storage.objects ya vienen en la
// importacion de datos; aqui se sube el contenido con upsert sobre la misma
// ruta. El dueno original se restaura despues (ver docs/CORRER_EN_LAN.md).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("Falta la carpeta con los archivos del respaldo.");

const env = Object.fromEntries(
  readFileSync("apps/web/.env.local", "utf8")
    .split(/\r?\n/)
    .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.replace(/^"|"$/g, "")]),
);
const api = env.SUPABASE_INTERNAL_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!api || !key) throw new Error("apps/web/.env.local no tiene SUPABASE_INTERNAL_URL o SUPABASE_SERVICE_ROLE_KEY.");

const types = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".pdf": "application/pdf",
};

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

let ok = 0;
let total = 0;
for (const file of walk(root)) {
  total++;
  const [bucket, ...parts] = relative(root, file).split(sep);
  const url = `${api}/storage/v1/object/${bucket}/${parts.map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "x-upsert": "true",
      "Content-Type": types[extname(file).toLowerCase()] ?? "application/octet-stream",
    },
    body: readFileSync(file),
  });
  if (res.ok) ok++;
  else console.log(`FALLO ${res.status} ${bucket}/${parts.join("/")}: ${await res.text()}`);
}
console.log(`Subidos ${ok} de ${total}`);
