"""Prepara el volcado de datos de Supabase en la nube para importarlo en local.

Uso:
  python scripts/lan/build_cloud_import.py <data.sql> <columnas_locales.tsv> <salida.sql>

<columnas_locales.tsv> se obtiene de la base local (ver docs/CORRER_EN_LAN.md):
  esquema<TAB>tabla<TAB>columna, una fila por columna.

Que hace:
  - Cada COPY se ajusta a las columnas que existen en local. Las versiones de
    Auth y Storage del CLI pueden ir por detras de la nube; las columnas que
    faltan aqui se descartan y las tablas que no existen se omiten (se informa).
  - Vacia antes cada tabla destino (TRUNCATE ... CASCADE): reemplaza los datos
    sembrados por las migraciones con los de la nube.
  - Corre todo en una transaccion con session_replication_role = replica, para
    no disparar triggers (no se generan avisos ni correos al importar).
  - Los correos que en la nube seguian pendientes o fallidos quedan como
    'cancelled': el procesador local no los reenvia a destinatarios reales.
"""

import sys
from collections import defaultdict


def unquote(identifier: str) -> str:
    return identifier.strip('"')


def main() -> None:
    data_path, columns_path, out_path = sys.argv[1:4]

    local = defaultdict(list)
    with open(columns_path, encoding="utf-8") as handle:
        for line in handle:
            parts = line.rstrip("\n").split("\t")
            if len(parts) == 3:
                local[(parts[0], parts[1])].append(parts[2])

    blocks = []  # (schema, table, columns, rows)
    tail = []
    with open(data_path, encoding="utf-8") as handle:
        lines = iter(handle)
        for line in lines:
            if line.startswith("COPY "):
                header = line[len("COPY "):line.index(" (")]
                schema, table = (unquote(part) for part in header.split("."))
                columns = [unquote(c.strip()) for c in line[line.index("(") + 1:line.rindex(")")].split(",")]
                rows = []
                for row in lines:
                    if row.startswith("\\."):
                        break
                    rows.append(row.rstrip("\n"))
                blocks.append((schema, table, columns, rows))
            elif line.startswith("SELECT pg_catalog.setval"):
                tail.append(line.rstrip("\n"))

    out = [
        "BEGIN;",
        "SET session_replication_role = replica;",
        "SET client_min_messages = warning;",
        # Reglas CHECK agregadas despues como NOT VALID: en la nube no se
        # revisan las filas antiguas, pero COPY si las aplicaria. Se retiran
        # durante la carga y se restauran al final (ver CHECKS_RESTORE).
        "CREATE TEMP TABLE _syncut_checks ON COMMIT DROP AS",
        "  SELECT conrelid::regclass::text AS rel, conname,",
        "         regexp_replace(pg_get_constraintdef(oid), '\\s+NOT VALID$', '') AS def",
        "  FROM pg_constraint WHERE contype = 'c' AND connamespace = 'public'::regnamespace;",
        "DO $$ DECLARE r record; BEGIN",
        "  FOR r IN SELECT * FROM _syncut_checks LOOP",
        "    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.rel, r.conname);",
        "  END LOOP;",
        "END $$;",
    ]
    targets = [b for b in blocks if (b[0], b[1]) in local]
    for schema, table, _, rows in blocks:
        if (schema, table) not in local and rows:
            print(f"OMITIDA (no existe en local, {len(rows)} filas): {schema}.{table}")

    out.append(
        "TRUNCATE "
        + ", ".join(f'"{s}"."{t}"' for s, t, _, _ in targets)
        + " CASCADE;"
    )

    for schema, table, columns, rows in targets:
        keep = [i for i, c in enumerate(columns) if c in local[(schema, table)]]
        dropped = [c for c in columns if c not in local[(schema, table)]]
        if dropped and rows:
            print(f"{schema}.{table}: se descartan columnas {', '.join(dropped)}")
        if not rows:
            continue
        cols = ", ".join(f'"{columns[i]}"' for i in keep)
        out.append(f'COPY "{schema}"."{table}" ({cols}) FROM stdin;')
        for row in rows:
            fields = row.split("\t")
            out.append("\t".join(fields[i] for i in keep))
        out.append("\\.")

    out.extend(tail)
    # CHECKS_RESTORE: cada regla vuelve; si las filas importadas la cumplen
    # queda validada, si no queda NOT VALID como en la nube (sigue aplicando a
    # filas nuevas y modificadas).
    out.extend([
        "DO $$ DECLARE r record; BEGIN",
        "  FOR r IN SELECT * FROM _syncut_checks LOOP",
        "    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s NOT VALID', r.rel, r.conname, r.def);",
        "    BEGIN",
        "      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.rel, r.conname);",
        "    EXCEPTION WHEN check_violation THEN",
        "      RAISE WARNING 'Se conserva NOT VALID: %.%', r.rel, r.conname;",
        "    END;",
        "  END LOOP;",
        "END $$;",
    ])
    out.append(
        "UPDATE public.email_queue SET status = 'cancelled', "
        "last_error = 'Importado de la nube: no se reenvia desde el entorno local' "
        "WHERE status IN ('pending', 'failed', 'processing');"
    )
    out.append("COMMIT;")

    with open(out_path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("\n".join(out) + "\n")

    total = sum(len(b[3]) for b in targets)
    print(f"Listo: {len(targets)} tablas, {total} filas -> {out_path}")


if __name__ == "__main__":
    main()
