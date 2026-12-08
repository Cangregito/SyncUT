import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { canRoleOpenPath } from "./auth/roles";

/**
 * Cada prueba de este archivo corresponde a un hallazgo de la auditoria del
 * 11 de septiembre de 2026 y falla si el problema vuelve al codigo.
 *
 * Son comprobaciones sobre el codigo fuente, no pruebas de comportamiento: el
 * proyecto no tiene entorno DOM configurado. Detectan la reaparicion del patron
 * exacto que causo cada fallo, que es justo lo que se cuela en una revision.
 */

// AUDIT_ROOT permite ejecutar estas guardias contra otra copia del repositorio
// (por ejemplo el arbol anterior a los arreglos) para comprobar que detectan.
const webRoot = process.env.AUDIT_ROOT ?? fileURLToPath(new URL("..", import.meta.url));

function source(relativePath: string): string {
  return readFileSync(join(webRoot, relativePath), "utf8");
}

describe("B1 - credenciales de demostracion fuera del navegador", () => {
  it("no deja contrasenas en modulos que llegan al cliente", () => {
    for (const file of [
      "lib/auth/roles.ts",
      "app/(auth)/login/page.tsx",
      "components/layout/dashboard-shell.tsx",
    ]) {
      expect(source(file), `${file} no debe contener credenciales`).not.toMatch(
        /password\s*:\s*["'`]/i,
      );
    }
  });

  it("mantiene las credenciales en un modulo server-only", () => {
    const demo = source("lib/auth/demo-accounts.ts");
    expect(demo).toContain('import "server-only"');
  });

  it("no ofrece gobernanza a un clic desde la pantalla publica", () => {
    // Mover la contrasena al servidor no basta: un boton publico que concede
    // rol admin a cualquier visitante es el mismo riesgo.
    expect(source("lib/auth/roles.ts")).toMatch(
      /DEMO_QUICK_ACCESS_ROLES[^=]*=\s*\[[^\]]*\]/,
    );
    const quickAccess = source("lib/auth/roles.ts").match(
      /DEMO_QUICK_ACCESS_ROLES[^=]*=\s*(\[[^\]]*\])/,
    )?.[1];
    expect(quickAccess).not.toContain("admin");
    expect(source("app/(auth)/login/actions.ts")).toContain("DEMO_QUICK_ACCESS_ROLES.includes(role)");
  });

  it("hace el acceso de demostracion por Server Action", () => {
    const actions = source("app/(auth)/login/actions.ts");
    expect(actions.startsWith('"use server"')).toBe(true);
    expect(source("app/(auth)/login/page.tsx")).toContain("signInWithDemoRole");
  });
});

describe("B4 - el endpoint de estado de IA no es publico", () => {
  it("exige sesion y cachea la sonda del proveedor", () => {
    const route = source("app/api/chatbot/status/route.ts");
    expect(route).toContain("createSupabaseRequestClient");
    expect(route).toContain("401");
    expect(route).toMatch(/PROBE_TTL_MS|expiresAt/);
  });
});

describe("D1 - el formulario de justificaciones confirma el envio", () => {
  const form = source("components/justifications/justification-form.tsx");

  it("captura la referencia al formulario antes del primer await", () => {
    // `event.currentTarget` es null despues del despacho del evento: usarlo
    // tras un await lanzaba TypeError y mataba el mensaje de exito.
    expect(form).toContain("const form = event.currentTarget;");

    const handler = form.slice(form.indexOf("async function handleSubmit"));
    const afterFirstAwait = handler.slice(handler.indexOf("await "));
    expect(afterFirstAwait).not.toContain("event.currentTarget");
  });

  it("captura los fallos inesperados en lugar de dejar la promesa rota", () => {
    const handler = form.slice(form.indexOf("async function handleSubmit"));
    expect(handler).toMatch(/}\s*catch\s*(\(|\{)/);
  });
});

describe("D4 - la variante dark sigue al tema de la aplicacion", () => {
  it("declara @custom-variant dark anclada a data-theme", () => {
    // Sin esta declaracion, `dark:` apunta a prefers-color-scheme y los
    // componentes de components/ui/ ignoran el boton de tema.
    const css = source("app/globals.css");
    expect(css).toMatch(/@custom-variant\s+dark\s*\(/);
    expect(css).toMatch(/@custom-variant\s+dark[^;]*data-theme="dark"/);
  });
});

describe("D5 - las portadas administrativas adaptan su superficie", () => {
  it("no deja el degradado oscuro escrito en el JSX", () => {
    for (const file of [
      "app/(dashboard)/admin/page.tsx",
      "app/(dashboard)/admin/logs/page.tsx",
      "app/(dashboard)/admin/proyecto/page.tsx",
    ]) {
      expect(source(file), `${file} debe usar .admin-hero`).not.toContain("linear-gradient(135deg,#15131b");
      expect(source(file)).toContain("admin-hero");
    }
  });

  it("define la portada para ambos temas", () => {
    const css = source("app/globals.css");
    expect(css).toMatch(/^\.admin-hero\s*\{/m);
    expect(css).toMatch(/\[data-theme="light"\]\s*\.admin-hero\s*\{/);
  });
});

describe("D6 - la API de incidencias puede insertar y no filtra Postgres", () => {
  const route = source("app/api/incidencias/route.ts");

  it("resuelve team_id en el servidor, que es lo que exige la politica RLS", () => {
    expect(route).toContain("tutor_team_members");
    expect(route).toContain("team_id: membership.team_id");
  });

  it("no devuelve message, code ni hint del motor de base de datos", () => {
    for (const file of [
      "app/api/incidencias/route.ts",
      "app/api/incidencias/[id]/route.ts",
      "app/api/incidencias/[id]/comentarios/route.ts",
      "app/api/incidencias/metrics/route.ts",
    ]) {
      const contents = source(file);
      expect(contents, `${file} filtra detalle del motor`).not.toMatch(
        /(details|error):\s*\w*[Ee]rror\??\.(message|hint|code)/,
      );
    }
  });
});

describe("D2 - solicitar una cita explica siempre el resultado", () => {
  const page = source("app/(dashboard)/citas/page.tsx");
  const action = page.slice(
    page.indexOf("async function createAppointment"),
    page.indexOf("async function updateAppointmentStatus"),
  );

  it("no tiene salidas silenciosas", () => {
    expect(action).not.toMatch(/^\s*return;\s*$/m);
    expect(action.match(/citasError\(/g)?.length ?? 0).toBeGreaterThan(5);
  });

  it("captura el error del insert en lugar de ignorarlo", () => {
    expect(action).toContain("error: appointmentError");
    expect(action).toContain("if (appointmentError || !appointment)");
  });

  it("hereda modalidad y lugar del bloque publicado", () => {
    // Pedir la modalidad aparte permitia contradecir el horario elegido.
    expect(action).toContain("isAppointmentModality(slot.modality)");
    expect(action).toContain("slot.location");
    expect(page).not.toContain('<ModalityDetailsFields mode="appointment" />');
  });

  it("muestra el resultado en pantalla", () => {
    expect(page).toContain("params.error");
    expect(page).toContain("params.exito");
  });
});

describe("A5 - los dias habiles salen de la disponibilidad real", () => {
  it("no bloquea sabado y domingo en duro", () => {
    const picker = source("components/appointments/appointment-slot-picker.tsx");
    expect(picker).not.toContain("weekday === 0 || weekday === 6");

    const page = source("app/(dashboard)/citas/page.tsx");
    expect(page).not.toMatch(/requestedDay === 0 \|\| requestedDay === 6/);
  });
});

describe("D3 - el alumno puede responder a una solicitud de informacion", () => {
  const page = source("app/(dashboard)/justificaciones/page.tsx");

  it("expone una accion de respuesta sobre el mismo folio", () => {
    expect(page).toContain("async function respondToInfoRequest");
    expect(page).toContain("respond_to_justification_info_request");
  });

  it("muestra el formulario solo al dueno de una solicitud en ese estado", () => {
    expect(page).toContain('item.student_id === profile.id && item.status === "requires_more_info"');
  });

  it("permite adjuntar evidencia adicional", () => {
    const action = page.slice(
      page.indexOf("async function respondToInfoRequest"),
      page.indexOf("async function addReviewNote"),
    );
    expect(action).toContain("evidencias_justificaciones");
    expect(action).toContain("justification_files");
  });
});

describe("M4 - los errores del motor no llegan al usuario", () => {
  it("no imprime el mensaje crudo de una consulta fallida", () => {
    const page = source("app/(dashboard)/justificaciones/page.tsx");
    expect(page).not.toContain("justificationsError.message");
  });

  it("solo propaga mensajes que la propia funcion SQL redacto", () => {
    const page = source("app/(dashboard)/justificaciones/page.tsx");
    expect(page).toContain('["42501", "22023", "P0002"].includes(error.code ?? "")');
  });
});

describe("A1/A2 - la barra superior no ofrece destinos muertos", () => {
  const shell = source("components/layout/dashboard-shell.tsx");

  it("deriva los destinos del rol en lugar de fijarlos", () => {
    expect(shell).toContain("getModulesForRole(role)");
    expect(shell).toContain("const notificationsLink");
    expect(shell).toContain("const homeLink");
    // Antes habia enlaces fijos a /dashboard y /chatbot que el proxy rebotaba.
    expect(shell).not.toContain('href="/dashboard"');
    expect(shell).not.toContain('href="/chatbot"');
  });

  it("retira el buscador sin accion conectada", () => {
    expect(shell).not.toContain('placeholder="Buscar en el portal..."');
  });

  it("pinta el indicador solo cuando hay avisos sin leer", () => {
    expect(shell).toContain("unreadCount > 0");
    expect(source("app/(dashboard)/layout.tsx")).toContain('count: "exact"');
  });

  it("cierra los menus con Escape y bloquea el scroll de fondo", () => {
    expect(shell).toContain('event.key !== "Escape"');
    expect(shell).toContain('document.body.style.overflow = "hidden"');
  });
});

describe("A3 - los listados estan acotados", () => {
  it("pagina las notificaciones", () => {
    const page = source("app/(dashboard)/notificaciones/page.tsx");
    expect(page).toContain(".range(");
    expect(page).toContain("PAGE_SIZE");
  });

  it("limita justificaciones e incidencias", () => {
    // Antes bastaba .limit(50); desde A2/A4 (auditoria UX 2026-12-06) se paginan.
    expect(source("app/(dashboard)/justificaciones/page.tsx")).toMatch(/\.range\(\s*\(requestedPage - 1\) \* JUSTIFICATION_PAGE_SIZE/);
    expect(source("app/(dashboard)/incidencias/page.tsx")).toMatch(/\.range\(\s*\(requestedPage - 1\) \* INCIDENT_PAGE_SIZE/);
  });
});

describe("A4 - cada aviso abre su tramite", () => {
  it("usa metadata para construir el destino", () => {
    const page = source("app/(dashboard)/notificaciones/page.tsx");
    expect(page).toContain("function notificationTarget");
    expect(page).toContain("metadata.justification_id");
    expect(page).toContain("Abrir tramite");
  });
});

describe("A6 - Lumi escala igual por las dos ramas y alguien lo ve", () => {
  const page = source("app/(dashboard)/chatbot/page.tsx");

  it("la rama de IA tambien crea la escalacion", () => {
    const aiBranch = page.slice(page.indexOf("if (aiAnswer) {"), page.indexOf("} else if (match) {"));
    expect(aiBranch).toContain("match?.requires_handoff");
    expect(aiBranch).toContain("chatbot_handoffs");
  });

  it("existe una bandeja para quien puede atenderlas", () => {
    expect(page).toContain("canAttendHandoffs");
    expect(page).toContain('.eq("status", "pending")');
    expect(page).toContain("async function resolveHandoff");
  });
});

describe("A7 - la proteccion de rutas usa la tabla de permisos", () => {
  const proxy = source("proxy.ts");

  it("no depende de un caso especial para admin", () => {
    expect(proxy).toContain("getModulesForRole(role)");
    expect(proxy).not.toContain('profile?.role === "admin"');
  });

  it("cubre tambien la bandeja docente", () => {
    expect(proxy).toContain('"/docente"');
  });
});

describe("A8 - sin controles decorativos", () => {
  it("el boton de roadmap lleva a su seccion", () => {
    expect(source("components/modules/executive-dashboard/sections/executive-header.tsx")).toContain('href="#roadmap"');
    expect(source("components/modules/executive-dashboard/executive-dashboard-page.tsx")).toContain('id="roadmap"');
  });

  it("no quedan enlaces a # ni casillas inertes", () => {
    for (const file of ["app/(auth)/login/page.tsx", "app/(auth)/signup/page.tsx"]) {
      expect(source(file), `${file} tiene enlaces a #`).not.toContain('href="#"');
    }
    expect(source("app/(auth)/login/page.tsx")).not.toContain('id="remember-me"');
  });
});

describe("M1/M2 - el observatorio solo afirma lo que mide", () => {
  const data = source("components/modules/executive-dashboard/data.ts");

  it("no conserva datos fabricados que nadie renderiza", () => {
    for (const dead of ["globalActivity", "chartData", "export const owners", "export const modules"]) {
      expect(data, `${dead} deberia estar eliminado`).not.toContain(dead);
    }
  });

  it("no declara un uptime que no se mide", () => {
    expect(data).not.toContain("99.98%");
    expect(data).not.toContain("Uptime sistema");
  });

  it("el estado del sistema sale de la lectura real", () => {
    expect(data).not.toContain("online: true");
    expect(source("components/modules/executive-dashboard/executive-dashboard-page.tsx")).toContain(
      "online: liveStats.hasLiveSource",
    );
  });
});

describe("M3 - la interfaz habla de tareas, no de implementacion", () => {
  it("no muestra el reparto por squad al alumno", () => {
    expect(source("components/layout/dashboard-shell.tsx")).toContain('role === "admin"');
    for (const file of [
      "app/(dashboard)/citas/page.tsx",
      "app/(dashboard)/justificaciones/page.tsx",
      "app/(dashboard)/incidencias/page.tsx",
      "app/(dashboard)/notificaciones/page.tsx",
    ]) {
      expect(source(file), `${file} muestra la etiqueta de squad`).not.toMatch(/>Squad \d</);
    }
  });

  it("no nombra RLS ni Supabase en textos de usuario", () => {
    for (const file of [
      "app/(dashboard)/citas/page.tsx",
      "app/(dashboard)/dashboard/page.tsx",
      "app/(dashboard)/incidencias/page.tsx",
    ]) {
      expect(source(file), `${file} menciona RLS al usuario`).not.toContain("por RLS");
    }
  });

  it("da al portal un titulo propio", () => {
    const layout = source("app/layout.tsx");
    expect(layout).not.toContain('title: "Centro Ejecutivo de Avance"');
    expect(layout).toContain("SyncUT");
  });
});

describe("Revalidacion - defectos introducidos por los propios arreglos", () => {
  it("'Abrir tramite' encuentra el expediente por id, no como texto", () => {
    const page = source("app/(dashboard)/justificaciones/page.tsx");
    expect(page).toContain('query = query.eq("id", term)');
    // El texto libre no puede romper la sintaxis de filtros de PostgREST.
    expect(page).toContain("replace(/[,()]/g");
  });

  it("los adjuntos por Server Action caben en el limite configurado", () => {
    const config = source("next.config.ts");
    expect(config).toMatch(/bodySizeLimit:\s*"\d+mb"/);
  });

  it("un fallo al registrar la evidencia no deja un archivo huerfano", () => {
    const page = source("app/(dashboard)/justificaciones/page.tsx");
    const action = page.slice(
      page.indexOf("async function respondToInfoRequest"),
      page.indexOf("async function addReviewNote"),
    );
    expect(action).toContain("error: fileRowError");
    expect(action).toContain(".remove([filePath])");
  });

  it("una pagina de notificaciones fuera de rango redirige a la ultima", () => {
    const page = source("app/(dashboard)/notificaciones/page.tsx");
    expect(page).toContain("if (requestedPage > totalPages)");
    expect(page).not.toContain("Math.min(requestedPage, totalPages)");
  });
});

describe("U02 - sin desbordamiento horizontal en movil", () => {
  it("la columna principal puede encoger por debajo de su contenido", () => {
    // Sin min-w-0 el flex item crecia hasta el contenido mas ancho y toda la
    // pagina pasaba de 390 a 468 px.
    expect(source("components/layout/dashboard-shell.tsx")).toMatch(
      /className="flex-1 min-w-0 md:ml-64 flex flex-col min-h-screen"/,
    );
  });

  it("el nombre de archivo de una evidencia no impone su ancho", () => {
    // Un nombre sin espacios no se parte: su tope debe ser relativo al viewport.
    expect(source("app/(dashboard)/justificaciones/page.tsx")).toContain("max-w-[40vw]");
  });

  it("las rejillas del observatorio definen columna base", () => {
    // `grid` sin `grid-cols` crea una pista auto que crece con los carruseles
    // en vez de dejarles hacer scroll.
    expect(source("components/modules/executive-dashboard/executive-dashboard-page.tsx")).not.toMatch(
      /className="grid gap-4 (?:md|lg|xl):grid-cols/,
    );
  });

  it("los formularios de administracion apilan en pantallas estrechas", () => {
    expect(source("app/(dashboard)/admin/page.tsx")).not.toContain('className="grid grid-cols-[1fr_1.4fr_auto] gap-2"');
    expect(source("app/(dashboard)/admin/page.tsx")).toContain('<form className="flex flex-wrap gap-2">');
  });
});

describe("Recuperacion - el motivo de volver al login se muestra", () => {
  it("la pantalla de acceso lee ?error=", () => {
    const login = source("app/(auth)/login/page.tsx");
    expect(login).toContain('.get("error")');
    expect(login).toContain("account_inactive");
  });

  it("recuperacion no muestra mensajes crudos del proveedor", () => {
    expect(source("app/(auth)/forgot-password/page.tsx")).not.toContain("setErrorMsg(error.message)");
    expect(source("app/(auth)/reset-password/page.tsx")).not.toContain("setErrorMsg(error.message)");
  });
});

describe("Marca - paleta azul/menta sin restos de morado", () => {
  it("los tokens del tema parten de los colores institucionales", () => {
    const css = source("app/globals.css");
    expect(css).toContain("--primary-container: #274978");
    expect(css).toContain("--primary: #274978");
    expect(css).toContain("--tertiary: #4cd49e");
  });

  it("las vistas administrativas usan tokens semanticos, no violet-*", () => {
    for (const file of [
      "app/globals.css",
      "app/(dashboard)/admin/page.tsx",
      "app/(dashboard)/admin/logs/page.tsx",
      "app/(dashboard)/admin/logs/logs-filter-bar.tsx",
      "app/(dashboard)/admin/proyecto/page.tsx",
    ]) {
      expect(source(file), `${file} no debe usar la paleta violet`).not.toMatch(/\b(violet|purple|indigo|fuchsia)-\d{3}\b/);
    }
  });
});

describe("Graficas - kit de components/charts", () => {
  it("todo componente que importa recharts declara use client", () => {
    for (const file of ["components/charts/signal-trend.tsx", "components/charts/donut-chart.tsx"]) {
      const code = source(file);
      expect(code).toContain('from "recharts"');
      expect(code.trimStart().startsWith('"use client"'), `${file} debe empezar con "use client"`).toBe(true);
    }
  });

  it("las primitivas SVG no cargan recharts ni hooks (se renderizan en servidor)", () => {
    for (const file of [
      "components/charts/health-gauge.tsx",
      "components/charts/progress-ring.tsx",
      "components/charts/stacked-bar.tsx",
      "components/charts/sparkline.tsx",
    ]) {
      const code = source(file);
      expect(code, `${file} no debe importar recharts`).not.toContain("recharts");
      expect(code, `${file} no debe usar hooks`).not.toMatch(/\buse(State|Effect|Ref|Memo)\(/);
    }
  });

  it("las rejillas de graficas definen columna base para movil", () => {
    for (const file of ["app/(dashboard)/equipo/page.tsx", "app/(dashboard)/dashboard/page.tsx", "app/(dashboard)/incidencias/page.tsx"]) {
      expect(source(file), `${file}`).not.toMatch(/className="grid gap-4 (?:md|lg|xl):grid-cols/);
    }
    expect(source("app/globals.css")).toMatch(/--chart-amber:/);
    expect(source("app/globals.css")).toMatch(/@keyframes chart-draw/);
  });
});

describe("LAN - la app se sirve por http://<IP>, sin contexto seguro", () => {
  // crypto.randomUUID, crypto.subtle, navigator.clipboard y similares solo
  // existen en HTTPS o localhost. En la red local el navegador no los tiene y
  // el formulario de justificacion se caia tras guardar, sin subir la evidencia.
  it("los componentes de navegador no usan APIs exclusivas de contexto seguro", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (dir: string): string[] =>
      readdirSync(join(webRoot, dir)).flatMap((entry) => {
        const rel = `${dir}/${entry}`;
        return statSync(join(webRoot, rel)).isDirectory() ? walk(rel) : rel.endsWith(".tsx") || rel.endsWith(".ts") ? [rel] : [];
      });
    const clientFiles = [...walk("components"), ...walk("app")].filter((file) => source(file).startsWith('"use client"'));
    for (const file of clientFiles) {
      const code = source(file).replace(/typeof crypto\.randomUUID === "function"\) return crypto\.randomUUID\(\)/g, "");
      expect(code, `${file}`).not.toMatch(/crypto\.randomUUID\(|crypto\.subtle|navigator\.clipboard|navigator\.share\(/);
    }
  });
});

describe("C1/C2 (auditoria UX 2026-12-06) - el docente recibe y abre sus justificantes", () => {
  const migrationsDir = join(webRoot, "../../supabase/migrations");

  it("la ultima politica de lectura de equipos incluye al docente", () => {
    const latest = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => readFileSync(join(migrationsDir, name), "utf8"))
      .filter((sql) => sql.includes('CREATE POLICY "tutor_teams_select_related"'))
      .at(-1);
    expect(latest).toBeDefined();
    const policy = latest!.slice(latest!.lastIndexOf('CREATE POLICY "tutor_teams_select_related"'));
    expect(policy.slice(0, policy.indexOf(";"))).toContain("is_tutor_team_teacher(");
  });

  it("la bandeja docente no descarta entregas por el join del equipo", () => {
    expect(source("app/(dashboard)/docente/page.tsx")).not.toContain("tutor_teams!inner");
  });

  it("los avisos solo enlazan rutas que el rol puede abrir", () => {
    const page = source("app/(dashboard)/notificaciones/page.tsx");
    expect(page).toContain("canRoleOpenPath(role, target)");
    expect(page).toContain("notificationTarget(item, profile.role)");
    expect(canRoleOpenPath("teacher", "/justificaciones?q=abc")).toBe(false);
    expect(canRoleOpenPath("teacher", "/docente")).toBe(true);
    expect(canRoleOpenPath("student", "/justificaciones?q=abc")).toBe(true);
  });
});

describe("A1 (auditoria UX 2026-12-06) - Incidencias y demas rejillas caben en el celular", () => {
  function tsxFiles(dir: string): string[] {
    return readdirSync(join(webRoot, dir), { withFileTypes: true }).flatMap((entry) => {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return tsxFiles(relative);
      return entry.name.endsWith(".tsx") ? [relative] : [];
    });
  }

  it("toda rejilla con pistas a medida define columna base para movil", () => {
    // Sin `grid-cols-1` la pista implicita crece hasta la opcion mas larga de un
    // select: Incidencias del tutor medía 462 px en una pantalla de 390.
    for (const file of [...tsxFiles("app"), ...tsxFiles("components")]) {
      for (const className of source(file).match(/className="[^"]*grid-cols-\[[^"]*"/g) ?? []) {
        expect(className, file).toMatch(/(?:^|[\s"])grid-cols-1\s/);
      }
    }
  });

  it("las tarjetas y filtros de Incidencias pueden encoger y bajar de linea", () => {
    const page = source("app/(dashboard)/incidencias/page.tsx");
    expect(page).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]");
    expect(page).toContain('<div className="flex flex-wrap gap-2 text-xs">');
    expect(page).toContain('<article key={item.id} className="min-w-0 ');
  });
});

describe("A7/A8 (auditoria UX 2026-12-06) - cada accion avisa su resultado", () => {
  const pages = {
    "app/(dashboard)/incidencias/page.tsx": 'incidentFeedback("exito"',
    "app/(dashboard)/justificaciones/page.tsx": 'justificationFeedback("exito"',
    "app/(dashboard)/citas/page.tsx": "citasExito(",
  } as const;

  function serverActions(page: string): Array<[string, string]> {
    const starts = [...page.matchAll(/async function (\w+)\(formData: FormData\) \{\s*"use server";/g)];
    return starts.map((match, index) => {
      const end = index + 1 < starts.length ? starts[index + 1].index : page.indexOf("export default");
      return [match[1], page.slice(match.index, end)];
    });
  }

  for (const [file, successCall] of Object.entries(pages)) {
    it(`${file}: ninguna server action termina en silencio`, () => {
      const page = source(file);
      const actions = serverActions(page);
      expect(actions.length).toBeGreaterThan(2);
      for (const [name, body] of actions) {
        expect(body, `${name} tiene un return silencioso`).not.toMatch(/^\s*return;\s*$/m);
        expect(body, `${name} no confirma el exito`).toContain(successCall);
      }
    });

    it(`${file}: muestra el aviso flotante`, () => {
      expect(source(file)).toContain("<ActionFeedback exito={params.exito} error={params.error} aviso={params.aviso} />");
    });
  }

  it("el aviso vuelve a la misma vista sin perder filtros", () => {
    const helper = source("lib/action-feedback.ts");
    expect(helper).toContain('get("referer")');
    expect(helper).toContain("previous.pathname === basePath");
  });

  it("el aviso no hace perder el lugar ni se confunde con la accion siguiente", () => {
    const toast = source("components/ui/action-feedback.tsx");
    expect(toast).toContain('document.addEventListener("submit", remember, true)');
    expect(toast).toContain("window.scrollTo(");
    expect(toast).toContain('document.addEventListener("submit", hide, true)');
  });

  it("A8: el reporte de incidencia no nace como prioridad alta", () => {
    const page = source("app/(dashboard)/incidencias/page.tsx");
    expect(page).toContain('<select name="priority" defaultValue="media"');
  });
});

describe("C4 (auditoria UX 2026-12-06) - Lumi responde con lo que la plataforma sabe", () => {
  const ai = source("lib/chatbot/ai.ts");

  it("elige el conocimiento por relevancia, no las primeras 30 filas", () => {
    expect(ai).not.toContain(".slice(0, 30)");
    expect(ai).toContain("rankKnowledge(question, knowledge, ");
    expect(ai).toContain("PLATFORM_RULES");
  });

  it("revisa la respuesta antes de mostrarla", () => {
    expect(ai).toContain("stripUngroundedContacts(raw, reference)");
  });

  it("el formulario usa las mismas reglas que se le dan a Lumi", () => {
    const form = source("components/justifications/justification-form.tsx");
    expect(form).toContain("localDateValue(-JUSTIFICATION_WINDOW_DAYS)");
    expect(form).toContain("> JUSTIFICATION_MAX_DAYS");
    expect(form).not.toMatch(/localDateValue\(-?3\)/);
  });
});

describe("A5/A6 (auditoria UX 2026-12-06) - la accion principal va primero", () => {
  const dashboard = source("app/(dashboard)/dashboard/page.tsx");

  it("el inicio tiene h1 y empieza por lo que sigue", () => {
    expect(dashboard).toMatch(/<h1[\s>]/);
    expect(dashboard.indexOf("Lo que sigue")).toBeGreaterThan(0);
    expect(dashboard.indexOf("Lo que sigue")).toBeLessThan(dashboard.indexOf("<KpiCard label="));
    expect(dashboard.indexOf("Lo que sigue")).toBeLessThan(dashboard.indexOf("<DonutChart"));
  });

  it("el inicio no muestra nombres internos ni enlaces que rebotan", () => {
    expect(dashboard).not.toContain("item.squad");
    expect(dashboard).not.toContain('href="/dashboard"');
    expect(dashboard).toContain("actions.filter((action) => canRoleOpenPath(profile.role, action.href))");
  });

  it("cada enlace con ancla del inicio llega a un id que existe", () => {
    const owners: Record<string, string[]> = {
      "/justificaciones": ["app/(dashboard)/justificaciones/page.tsx", "components/justifications/justification-form.tsx"],
      "/citas": ["app/(dashboard)/citas/page.tsx"],
      "/incidencias": ["app/(dashboard)/incidencias/page.tsx"],
      "/equipo": ["app/(dashboard)/equipo/page.tsx"],
    };
    const links = [...dashboard.matchAll(/"(\/[a-z]+)(?:\?[^"#]*)?#([a-z-]+)"/g)];
    expect(links.length).toBeGreaterThan(5);
    for (const [, path, anchor] of links) {
      const files = owners[path];
      expect(files, `${path}#${anchor}`).toBeDefined();
      expect(files.some((file) => source(file).includes(`id="${anchor}"`)), `${path}#${anchor}`).toBe(true);
    }
  });

  it("quien revisa ve primero lo que espera accion", () => {
    const page = source("app/(dashboard)/justificaciones/page.tsx");
    expect(page).toContain('status === "pending" ? 0 : status === "requires_more_info" ? 1 : 2');
  });

  it("el icono de un modulo no desaparece al pasar el puntero en tema claro", () => {
    // [data-theme="light"] .bg-surface-container lleva !important y anulaba el
    // group-hover del fondo: icono blanco sobre blanco.
    expect(dashboard).not.toMatch(/bg-surface-container[^"]*group-hover:bg-/);
  });

  it("formularios y listas aparecen antes que las graficas", () => {
    const checks: Array<[string, string]> = [
      ["app/(dashboard)/justificaciones/page.tsx", "<JustificationForm />"],
      ["app/(dashboard)/justificaciones/page.tsx", 'id="cola"'],
      ["app/(dashboard)/incidencias/page.tsx", 'id="nuevo-reporte"'],
      ["app/(dashboard)/incidencias/page.tsx", 'id="lista"'],
      ["app/(dashboard)/citas/page.tsx", 'id="nueva-cita"'],
      ["app/(dashboard)/citas/page.tsx", 'id="citas-registradas"'],
    ];
    for (const [file, marker] of checks) {
      const page = source(file);
      const markup = page.slice(page.indexOf("  return ("));
      expect(markup.indexOf(marker), `${file}: ${marker}`).toBeGreaterThan(0);
      expect(markup.indexOf(marker), `${file}: ${marker} antes de las graficas`).toBeLessThan(markup.indexOf("<DonutChart"));
    }
  });
});

describe("A2/A4 (auditoria UX 2026-12-06) - listas cortas, filtrables y con lo secundario plegado", () => {
  const incidencias = source("app/(dashboard)/incidencias/page.tsx");
  const justificaciones = source("app/(dashboard)/justificaciones/page.tsx");
  const citas = source("app/(dashboard)/citas/page.tsx");

  it("las tres listas van paginadas con conteo exacto", () => {
    expect(incidencias).toMatch(/INCIDENT_PAGE_SIZE = \d+/);
    expect(justificaciones).toMatch(/JUSTIFICATION_PAGE_SIZE = \d+/);
    expect(citas).toMatch(/APPOINTMENT_PAGE_SIZE = \d+/);
    expect(incidencias).toContain('{ count: "exact" }');
    expect(justificaciones).toContain('{ count: "exact" }');
    for (const page of [incidencias, justificaciones, citas]) {
      expect(page).toContain("Siguientes");
      expect(page).toContain("Anteriores");
    }
  });

  it("una pagina fuera de rango vuelve a la ultima con resultados", () => {
    for (const page of [incidencias, justificaciones, citas]) {
      expect(page).toMatch(/requestedPage > totalPages\)\)? \{[\s\S]{0,400}?redirect\(/);
    }
    // Pasado el final PostgREST responde 416 sin conteo: tambien debe redirigir.
    expect(incidencias).toContain('error?.code === "PGRST103"');
    expect(justificaciones).toContain('justificationsError?.code === "PGRST103"');
  });

  it("los filtros de incidencias se filtran en el servidor y marcan cual esta activo", () => {
    expect(incidencias).toContain('.lt("sla_due_at", nowIso)');
    expect(incidencias).toContain("aria-current");
    expect(incidencias).toContain("Quitar filtros");
  });

  it("quien revisa justificaciones abre en lo pendiente, con pestañas", () => {
    expect(justificaciones).toMatch(/isReviewer\s*\?\s*"pending"/);
    expect(justificaciones).toContain("Por revisar");
    expect(justificaciones).toContain("aria-current");
  });

  it("las citas se separan en activas e historial", () => {
    expect(citas).toContain('params.vista === "historial"');
    expect(citas).toContain("aria-current");
  });

  it("los formularios y bitacoras secundarios van plegados en <details>", () => {
    expect(incidencias).toMatch(/<details[^>]*>\s*<summary[^>]*>\s*Gestionar incidencia/);
    expect(incidencias).toMatch(/<summary[^>]*>\s*Seguimiento \(/);
    expect(incidencias).toMatch(/<summary[^>]*>\s*Bitácora \(/);
    expect(justificaciones).toMatch(/<summary[^>]*>\s*Agregar nota interna/);
    expect(citas).toMatch(/<summary[^>]*>\s*Registrar asistencia/);
    expect(citas).toMatch(/<summary[^>]*>\s*Registrar seguimiento/);
    expect(citas).toMatch(/<summary[^>]*>\s*Detalle e historial/);
  });

  it("la bitacora habla en palabras, no en codigos internos", () => {
    expect(incidencias).toContain("auditEventLabels");
    expect(citas).toContain("auditEventLabels[event.event_type]");
    expect(citas).not.toMatch(/\{event\.event_type\}/);
    expect(incidencias).not.toMatch(/\{event\.event_type\}/);
  });

  it("el selector de responsable muestra el rol en espanol", () => {
    expect(incidencias).toContain("ROLE_LABELS[toUserRole(member.role)]");
  });

  it("la tarjeta de cita ya no repite la disponibilidad completa del tutor", () => {
    expect(citas).not.toContain("Disponibilidad del tutor");
  });
});

describe("A3 (auditoria UX 2026-12-06) - las cifras de Incidencias cuentan lo mismo", () => {
  const page = source("app/(dashboard)/incidencias/page.tsx");
  const api = source("app/api/incidencias/metrics/route.ts");
  const migrationDir = join(webRoot, "..", "..", "supabase", "migrations");
  const migration = readdirSync(migrationDir).find((name) => name.endsWith("_incident_metrics.sql"));

  it("la agregacion vive en la base y respeta el alcance RLS de quien consulta", () => {
    expect(migration, "falta la migracion incident_metrics").toBeTruthy();
    const sql = readFileSync(join(migrationDir, migration!), "utf8");
    expect(sql).toContain("SECURITY INVOKER");
    expect(sql).not.toContain("SECURITY DEFINER");
    expect(sql).toMatch(/GROUP BY i\.priority, i\.status/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.incident_metrics\(\) FROM anon/);
  });

  it("contadores y graficas salen de la misma fuente, sin muestras", () => {
    expect(page).toContain('supabase.rpc("incident_metrics")');
    expect(page).not.toContain(".limit(500)");
    expect(page).not.toMatch(/activeTotal|overdueTotal/);
    expect(page).toContain("const activeCount = sumWhere(isActive)");
  });

  it("el panorama dice que cuenta y ya no muestra un contador sin sentido", () => {
    expect(page).toContain("metricsScope");
    expect(page).toContain("sin importar los filtros de la lista");
    expect(page).not.toContain("Staff disponible");
  });

  it("la API de metricas no trae filas sueltas que PostgREST pueda truncar", () => {
    expect(api).toContain('supabase.rpc("incident_metrics")');
    expect(api).not.toContain('.select("priority, status")');
  });
});

describe("C3 (auditoria UX 2026-12-06) - la base no acepta escrituras que se salten las reglas", () => {
  const migrationDir = join(webRoot, "..", "..", "supabase", "migrations");
  const name = readdirSync(migrationDir).find((file) => file.endsWith("_enforce_business_writes.sql"));
  const sql = name ? readFileSync(join(migrationDir, name), "utf8") : "";

  it("existe la migracion y las sondas para repetir la prueba", () => {
    expect(name, "falta la migracion enforce_business_writes").toBeTruthy();
    const probes = readFileSync(join(webRoot, "..", "..", "scripts", "c3_permission_probes.sql"), "utf8");
    expect(probes).toContain("ROLLBACK;");
    expect(probes).toContain("P0-01 alumno inserta justificacion ya aprobada");
    expect(probes).toContain("P1-04 alumno avisa \"aprobada\" a su tutor");
  });

  it("P0-01: el alumno solo inserta solicitudes pendientes, sin revisor", () => {
    const policy = sql.slice(sql.indexOf("CREATE POLICY justifications_insert_policy"));
    expect(policy).toMatch(/status = 'pending'\s+AND reviewer_id IS NULL\s+AND review_notes IS NULL/);
    expect(sql).toContain("REVOKE UPDATE ON public.justifications FROM anon, authenticated;");
  });

  it("P0-02: las citas cambian de estado solo por RPC y el alumno solo solicita a su tutor", () => {
    expect(sql).toContain("REVOKE UPDATE ON public.appointments FROM anon, authenticated;");
    expect(sql).toMatch(/has_role\(ARRAY\['student'\]\)\s+AND status = 'pendiente'\s+AND public\.has_tutoring_link/);
  });

  it("P0-02: una cuenta suspendida no escribe aunque su token siga vigente", () => {
    for (const table of ["justifications", "appointments", "justification_teacher_deliveries"]) {
      expect(sql).toContain(`BEFORE INSERT OR UPDATE ON public.${table}\n  FOR EACH ROW EXECUTE FUNCTION public.require_active_actor();`.replace(/\n/g, sql.includes("\r\n") ? "\r\n" : "\n"));
    }
    expect(sql).toMatch(/p\.account_status = 'active';\s+IF actor_role IS NULL THEN/);
  });

  it("P1-04: el alumno no puede emitir avisos de resolucion y todo aviso de estado coincide con el registro", () => {
    const studentEvents = sql.slice(sql.indexOf("student_events constant"), sql.indexOf("teacher_events constant"));
    for (const event of ["justification.approved", "justification.rejected", "appointment.completed", "appointment.confirmed", "incident.resolved"]) {
      expect(studentEvents).not.toContain(`'${event}'`);
    }
    expect(sql).toContain("no coincide con el registro");
    expect(sql).toContain("AND j.status::text = split_part(p_event_type, '.', 2)");
  });

  it("la app no actualiza citas ni justificaciones por UPDATE directo", () => {
    const files = [
      "app/(dashboard)/citas/page.tsx",
      "app/(dashboard)/justificaciones/page.tsx",
      "app/(dashboard)/equipo/page.tsx",
      "app/(dashboard)/docente/page.tsx",
      "components/justifications/justification-form.tsx",
    ];
    for (const file of files) {
      expect(source(file), file).not.toMatch(/from\(["'](appointments|justifications)["']\)\s*\.update\(/);
    }
  });
});

describe("M1/M7 (auditoria UX 2026-12-06) - todo campo de formulario tiene nombre accesible", () => {
  // Recorre la etiqueta hasta su ">" real, saltando llaves y comillas, para
  // que un "=>" dentro de onChange no la corte.
  function openingTag(text: string, start: number): string {
    let depth = 0;
    let quote: string | null = null;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'" || char === "`") {
        quote = char;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
      } else if (char === ">" && depth === 0) {
        return text.slice(start, i + 1);
      }
    }
    return text.slice(start);
  }

  function tsxFiles(dir: string): string[] {
    return readdirSync(join(webRoot, dir), { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
      .map((entry) => join(entry.parentPath, entry.name));
  }

  it("ningun select, textarea o input visible depende solo del placeholder", () => {
    const unnamed: string[] = [];
    for (const file of [...tsxFiles("app"), ...tsxFiles("components")]) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/<(select|textarea|input)\b/g)) {
        const tag = openingTag(text, match.index!);
        if (/type="(hidden|submit|button)"/.test(tag)) continue;
        if (/\{\.\.\.props\}/.test(tag)) continue; // componente base: el nombre lo pone quien lo usa
        if (/aria-label=|aria-labelledby=|\bid=/.test(tag)) continue;
        const before = text.slice(0, match.index);
        if (before.lastIndexOf("<label") > before.lastIndexOf("</label>")) continue;
        const line = before.split("\n").length;
        unnamed.push(`${file.slice(webRoot.length)}:${line} ${tag.slice(0, 80)}`);
      }
    }
    expect(unnamed).toEqual([]);
  });

  it("M7: fecha, hora y fecha limite de Equipo tienen etiqueta visible", () => {
    const equipo = source("app/(dashboard)/equipo/page.tsx");
    expect(equipo).toMatch(/Fecha l[ií]mite \(opcional\)<input name="due_at"/);
    expect(equipo).toMatch(/>Fecha<input name="scheduled_date"/);
    expect(equipo).toMatch(/>Inicio<input name="starts_at"/);
    expect(equipo).toMatch(/>Fin<input name="ends_at"/);
  });
});

describe("M2 (auditoria UX 2026-12-06) - controles tactiles de al menos 44 px", () => {
  it("evidencias: Ver y Descargar ya no miden 20 y 16 px", () => {
    expect(source("components/files/file-preview-modal.tsx")).toMatch(/className="inline-flex min-h-11 min-w-11[^"]*">Ver<\/button>/);
    expect(source("app/(dashboard)/justificaciones/page.tsx")).toMatch(/href=\{access\.downloadUrl\} className="inline-flex min-h-11/);
  });

  it("filtros, pestañas, paginacion y Abrir tramite usan min-h-11", () => {
    for (const file of ["app/(dashboard)/incidencias/page.tsx", "app/(dashboard)/justificaciones/page.tsx"]) {
      expect(source(file), file).not.toContain("min-h-9");
    }
    expect(source("app/(dashboard)/equipo/page.tsx")).toContain('<a key={label} href={href} className="inline-flex min-h-11');
    const notificaciones = source("app/(dashboard)/notificaciones/page.tsx");
    expect(notificaciones).toContain("inline-flex min-h-11 items-center rounded bg-primary-container");
    expect(notificaciones.match(/inline-flex min-h-11 items-center rounded border px-4/g)).toHaveLength(2);
    expect(source("app/(dashboard)/admin/logs/page.tsx").match(/inline-flex min-h-11 items-center rounded-lg border/g)).toHaveLength(2);
  });

  it("las 68 casillas de preferencias se tocan por su etiqueta completa", () => {
    const notificaciones = source("app/(dashboard)/notificaciones/page.tsx");
    expect(notificaciones.match(/<label className="inline-flex min-h-11 cursor-pointer[^"]*">\s*<input name="(in_app|email)" type="checkbox" className="size-5/g)).toHaveLength(2);
  });

  it("campos y selectores llegan a 44 px en el celular y los componentes base tambien", () => {
    const css = source("app/globals.css");
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*input:not\([^)]*\),\s*select \{\s*min-height: 2\.75rem;/);
    expect(source("components/ui/button.tsx")).toContain('default: "h-11 px-4 py-2"');
    expect(source("components/ui/input.tsx")).toContain('"h-11 w-full rounded-lg');
  });
});

describe("M3/M4 (auditoria UX 2026-12-06) - texto de 12 px o mas y contraste AA", () => {
  function tsxSources(dir: string): Array<[string, string]> {
    return readdirSync(join(webRoot, dir), { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx"))
      .map((entry) => {
        const file = join(entry.parentPath, entry.name);
        return [file.slice(webRoot.length), readFileSync(file, "utf8")] as [string, string];
      });
  }

  it("M3: ninguna clase de texto por debajo de 12 px", () => {
    const tiny = [...tsxSources("app"), ...tsxSources("components")]
      .filter(([, text]) => /text-\[(\d|10|11)(\.\d+)?px\]/.test(text))
      .map(([file]) => file);
    expect(tiny).toEqual([]);
  });

  it("M3: ejes, anillo y medidor de las graficas se leen a 12 px", () => {
    expect(source("components/charts/chart-theme.ts")).toContain("fontSize: 12 }");
    expect(source("components/modules/executive-dashboard/executive-dashboard-page.tsx")).not.toMatch(/fontSize: ([0-9]|1[01]) \}/);
    expect(source("components/charts/progress-ring.tsx")).toContain("fontSize={12}");
    // viewBox de 120 dibujado a w-32 (128 px): 11.5 unidades son ~12.3 px.
    const gauge = source("components/charts/health-gauge.tsx");
    expect(gauge).toContain('viewBox="0 0 120 84"');
    expect(gauge).toMatch(/fontSize=\{11\.5\}[^>]*>\s*PUNTOS 30 D/);
  });

  it("M4: la leyenda de Salud del grupo no se aclara con opacidad", () => {
    expect(source("components/charts/stacked-bar.tsx")).not.toContain("opacity-70");
  });

  it("M4: Admin y Logs no usan zinc-500/600 sobre fondo casi negro", () => {
    for (const file of ["app/(dashboard)/admin/page.tsx", "app/(dashboard)/admin/logs/page.tsx", "app/(dashboard)/admin/logs/logs-filter-bar.tsx"]) {
      expect(source(file), file).not.toMatch(/(?<![:\w-])text-zinc-(500|600)\b/);
    }
  });

  it("M4: en tema claro, diffs de la bitacora e insignias llegan a 4.5:1", () => {
    const css = source("app/globals.css");
    expect(css).toContain('[data-theme="light"] .text-emerald-200 { color: #065f46 !important; }');
    expect(css).toContain('[data-theme="light"] .text-red-200 { color: #991b1b !important; }');
    const badge = source("components/ui/badge.tsx");
    expect(badge).toContain("text-emerald-800 dark:text-emerald-300");
    expect(badge).toContain("text-amber-800 dark:text-amber-300");
  });
});

describe("M5/M6 (auditoria UX 2026-12-06) - un solo main, titulos en orden y desplazamiento con teclado", () => {
  const adminPages = ["app/(dashboard)/admin/page.tsx", "app/(dashboard)/admin/logs/page.tsx", "app/(dashboard)/admin/proyecto/page.tsx"];
  const scrollFiles = [
    ...adminPages,
    "components/modules/executive-dashboard/executive-dashboard-page.tsx",
    "components/modules/executive-dashboard/sections/activity-feed.tsx",
  ];

  it("M5: las paginas del panel no abren otro <main> dentro del shell", () => {
    expect(source("components/layout/dashboard-shell.tsx")).toContain('<main id="contenido-principal"');
    const pages = readdirSync(join(webRoot, "app/(dashboard)"), { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".tsx"));
    expect(pages.length).toBeGreaterThan(10);
    for (const file of pages) {
      expect(source(join("app/(dashboard)", file)), file).not.toMatch(/<main[\s>]/);
    }
  });

  it("M5: el Observatorio tiene un solo h1 y sus tarjetas cuelgan de h2", () => {
    expect(source("app/(dashboard)/admin/proyecto/page.tsx")).toContain("<h1");
    expect(source("components/modules/executive-dashboard/sections/executive-header.tsx")).not.toContain("<h1");
    expect(source("components/ui/card.tsx")).toMatch(/export function CardTitle[\s\S]*?<h2\b/);
    // Las etiquetas de los KPI no son titulos de seccion.
    expect(source("components/modules/executive-dashboard/sections/kpi-hero.tsx")).not.toContain("CardTitle");
  });

  it("M6: toda zona con desplazamiento propio se alcanza con el teclado", () => {
    for (const file of scrollFiles) {
      const tags = source(file).match(/<[A-Za-z][^<>]*overflow-(?:x-|y-)?(?:auto|scroll)\b[^<>]*>/g) ?? [];
      for (const tag of tags) {
        expect(tag, file).toContain("tabIndex={0}");
        expect(tag, file).toContain('role="region"');
        expect(tag, file).toMatch(/aria-label="[^"]+"/);
      }
    }
  });

  it("M6: los diffs de la bitacora se ajustan en vez de crear 100 zonas desplazables", () => {
    const pres = source("app/(dashboard)/admin/logs/page.tsx").match(/<pre className="[^"]*"/g) ?? [];
    expect(pres.length).toBe(2);
    for (const pre of pres) {
      expect(pre).toContain("whitespace-pre-wrap");
      expect(pre).not.toMatch(/overflow-(auto|scroll)/);
    }
  });
});

describe("Bajos (auditoria UX 2026-12-06) - lenguaje y pulido", () => {
  const visibleSourceFiles = ["app", "components", "lib"].flatMap((dir) =>
    (readdirSync(join(webRoot, dir), { recursive: true, encoding: "utf8" }) as string[])
      .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.(test|d)\.tsx?$/.test(file))
      .map((file) => join(dir, file)),
  );

  // Texto que ve la persona: literales con al menos un espacio y texto JSX.
  function visibleStrings(code: string): string[] {
    const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    const literals = withoutComments.match(/"[^"\n]*"|'[^'\n]*'|`[^`]*`/g) ?? [];
    const jsxText = (withoutComments.match(/>[^<>{}=;]*[A-Za-z][^<>{}=;]*</g) ?? []).map((text) => text.slice(1, -1));
    return [...literals.map((literal) => literal.slice(1, -1)), ...jsxText]
      .map((text) => text.replace(/\$\{[^}]*\}/g, " "))
      .filter((text) => /\s/.test(text.trim()) || /^[A-Z][a-z]+$/.test(text.trim()))
      .filter((text) => !text.startsWith("/") && !/^[a-z_, *.()!:]+$/.test(text) && !/\b(bg|text|border|flex|grid|rounded|px|py)-/.test(text));
  }

  it("las palabras de la interfaz llevan acento", () => {
    const unaccented = /(?<![\p{L}_.-])(informacion|justificacion|tramites?|revision|sesion|configuracion|titulo|descripcion|categorias?|pagina|codigo|buzon|semaforo|tutorias?|aqui|menu|medica|demostracion|administracion|aprobacion|metricas|minimo|envio|dia|dias|tecnica|unica|critico|pidio|quedo|unio|cambio a|respondio)(?![\p{L}_-])/iu;
    const offenders: string[] = [];
    for (const file of visibleSourceFiles) {
      for (const text of visibleStrings(source(file))) {
        const match = unaccented.exec(text);
        if (match) offenders.push(`${file}: "${match[0]}" en "${text.trim().slice(0, 80)}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("la base guarda y genera el texto con acentos, y Lumi sigue encontrando sus respuestas", () => {
    const migration = source("../../supabase/migrations/20261208000002_spanish_accents_in_system_text.sql");
    expect(migration).toContain("' se unió con el código '");
    expect(migration).toContain("RAISE EXCEPTION 'No se encontro % en %'");
    expect(migration).toContain("question = '¿Dónde entro al SISE?'");
    expect(migration).toContain("UPDATE public.notifications SET title = CASE title");
    const chatbot = source("app/(dashboard)/chatbot/page.tsx");
    expect(chatbot).toContain('.replace(/[¿?¡!.,;:]/g, "")');
    expect(chatbot).toContain("if (!text) return undefined;");
  });

  it("sin jerga tecnica a la vista", () => {
    const incidencias = source("app/(dashboard)/incidencias/page.tsx");
    expect(incidencias).not.toContain("public.incidents");
    expect(visibleStrings(incidencias).join("\n")).not.toMatch(/\bSLA\b/);
    expect(incidencias).toContain("72 h para media y 5 días para baja");
    expect(source("components/charts/health-gauge.tsx")).not.toMatch(/SCORE|Score de salud/);
    expect(source("app/(dashboard)/equipo/page.tsx")).not.toMatch(/×[12]`|que el score/);
    expect(source("components/modules/executive-dashboard/data.ts")).not.toMatch(/Hardening|policy de SLA/);
    expect(source("components/modules/executive-dashboard/executive-dashboard-page.tsx")).not.toMatch(/Health score|>Score:|SLA vencido/);
    const logs = source("app/(dashboard)/admin/logs/page.tsx");
    expect(logs).toContain("row.old_values==null?");
    expect(logs).toContain("row.new_values==null?");
  });

  it("Lumi muestra Markdown con formato y la evaluacion espera a que haya conversacion", () => {
    const chatbot = source("app/(dashboard)/chatbot/page.tsx");
    expect(chatbot).toContain("<LumiMarkdown content={message.content} />");
    expect(chatbot).not.toContain('defaultValue="5"');
    expect(chatbot).toContain('messages.some((message) => message.sender_type === "user")');
    expect(chatbot).toMatch(/<select aria-label="¿Qué tan útil fue Lumi\?" name="rating" required/);
  });

  it("enviar justificante al docente: buscador y enviados aparte", () => {
    const equipo = source("app/(dashboard)/equipo/page.tsx");
    expect(equipo).toContain("<DeliveryPicker options={deliveryOptions}/>");
    expect(equipo).toContain('"justification_teacher_deliveries" as "notifications"');
    const picker = source("components/justifications/delivery-picker.tsx");
    expect(picker).toContain("Sin enviar (");
    expect(picker).toContain("Ya enviados (");
    expect(picker).toContain('type="search"');
  });

  it("los equipos no se pueden confundir por nombre", () => {
    const equipo = source("app/(dashboard)/equipo/page.tsx");
    expect(equipo).not.toContain('|| "Equipo tutorial"');
    expect(equipo).toMatch(/aria-label="Nombre del equipo"\s*required\s*minLength=\{3\}/);
    expect(equipo).toContain(String.raw`.ilike("name", name.replace(/[\\%_]/g, "\\$&"))`);
    expect(equipo).toContain("{teamLabel(team)}");
    expect(equipo).toContain("General · {teamLabel(activeTeam)}");
  });

  it("notificaciones: totales reales, tipos agrupados y avisos por dia", () => {
    const page = source("app/(dashboard)/notificaciones/page.tsx");
    expect(page).not.toContain("Sin leer en esta página");
    expect(page).toContain("Sin leer en total");
    expect(page).toContain('aria-label="Avisos por tipo"');
    expect(page).toContain("itemsByDay.map((group)");
  });
  it("Observatorio y tipos de aviso tambien llevan acento", () => {
    const stats = JSON.parse(source("components/modules/executive-dashboard/git-stats.json")) as unknown;
    const texts: string[] = [];
    (function walk(node: unknown, key = "") {
      if (typeof node === "string" && /^(description|evidence)$/.test(key)) texts.push(node);
      else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) walk(v, k);
    })(stats);
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.filter((text) => /\b(modulo|tramites|bitacora|tutorias|auditoria|SLA)\b|\w+cion\b/.test(text))).toEqual([]);
    expect(source("../../scripts/generate-git-stats.js")).not.toMatch(/"El modulo /);
    const migration = source("../../supabase/migrations/20261208000002_spanish_accents_in_system_text.sql");
    expect(migration).toContain("WHERE slug = 'justification.info_provided';");
  });
});
