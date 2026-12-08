-- Bajos (auditoria UX 2026-12-06): la interfaz mezclaba textos con y sin
-- acentos. Este archivo corrige el texto que genera o guarda la base:
--   1. Mensajes de funciones (avisos al unirse a un equipo y errores).
--   2. Preguntas y respuestas de Lumi (chatbot_faq_entries).
--   3. Texto de sistema en avisos ya guardados. El texto escrito por usuarios
--      (titulos de solicitudes, nombres) no se toca: solo se reemplazan los
--      fragmentos fijos que ponia la plataforma.

-- 1. Funciones: se reescribe cada literal sobre la definicion vigente. Si un
--    literal ya no existe la migracion falla, en lugar de dejar la funcion a medias.
DO $$
DECLARE
  item record;
  def text;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('public.create_tutor_team', 'No se pudo generar un codigo unico.', 'No se pudo generar un código único.'),
      ('public.join_tutor_team', 'El codigo debe contener 6 letras o numeros.', 'El código debe contener 6 letras o números.'),
      ('public.join_tutor_team', 'Codigo de equipo no valido o inactivo.', 'Código de equipo no válido o inactivo.'),
      ('public.join_tutor_team', ' se unio con el codigo ', ' se unió con el código '),
      ('public.resolve_justification', 'Justificacion no encontrada.', 'Justificación no encontrada.'),
      ('public.resolve_justification', 'Solo el tutor asignado o administracion puede resolver esta justificacion.', 'Solo el tutor asignado o administración puede resolver esta justificación.'),
      ('public.resolve_justification', 'La justificacion ya tiene una resolucion final: %.', 'La justificación ya tiene una resolución final: %.'),
      ('public.resolve_justification', 'Transicion de estado no valida.', 'Transición de estado no válida.'),
      ('public.resolve_justification', 'La justificacion ya espera informacion adicional.', 'La justificación ya espera información adicional.'),
      ('public.respond_to_justification_info_request', 'Justificacion no encontrada.', 'Justificación no encontrada.'),
      ('public.respond_to_justification_info_request', 'Esta solicitud no esta esperando informacion adicional.', 'Esta solicitud no está esperando información adicional.'),
      ('public.respond_to_justification_info_request', 'Explica en al menos 10 caracteres que informacion agregas.', 'Explica en al menos 10 caracteres qué información agregas.'),
      ('public.emit_notification', 'Tu cuenta no esta activa.', 'Tu cuenta no está activa.'),
      ('public.emit_notification', 'Tipo de evento de notificacion no existe: %', 'Tipo de evento de notificación no existe: %'),
      ('public.require_active_actor', 'Tu cuenta no esta activa.', 'Tu cuenta no está activa.')
    ) AS t(fn, old_text, new_text)
  LOOP
    def := pg_get_functiondef(item.fn::regproc);
    IF position(quote_literal(item.old_text) IN def) = 0
       AND position(item.old_text IN def) = 0 THEN
      RAISE EXCEPTION 'No se encontro % en %', item.old_text, item.fn;
    END IF;
    EXECUTE replace(def, item.old_text, item.new_text);
  END LOOP;
END
$$;

-- 2. Lumi: preguntas con signos y acentos, respuestas con acentos y enes.
--    La busqueda normaliza acentos y puntuacion, asi que las coincidencias no cambian.
UPDATE public.chatbot_faq_entries SET question = '¿Cómo agendo una cita con mi tutor?', answer = 'Abre Citas con Tutor, selecciona a tu tutor asignado, elige un horario disponible y registra el motivo de seguimiento.' WHERE question = 'Como agendo una cita con mi tutor';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo consulto el estado de mi justificación?', answer = 'Entra al módulo Justificaciones. Ahí verás el folio, estado, vencimiento, evidencias, notas de revisión y bitácora completa.' WHERE question = 'Como consulto el estado de mi justificacion';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo entro a la biblioteca digital?', answer = 'Para alumnos, el usuario de Biblioteca Digital es la matrícula y la contraseña es UTCJ_matricula. Para personal docente y administrativo, usuario y contraseña usan UTCJ_numero de empleado.' WHERE question = 'Como entro a la biblioteca digital';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona el modelo de estudios de la UTCJ?', answer = 'El modelo UTCJ tiene dos etapas: primero TSU durante 6 cuatrimestres, con formación práctica, talleres, laboratorios y estadías; después puedes continuar 4 cuatrimestres más para obtener Ingeniería o Licenciatura.' WHERE question = 'Como funciona el modelo de estudios de la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca académica?', answer = 'La beca académica es condonación de inscripción para alumnos de alto rendimiento. La página publica rangos de descuento de 100%, 75%, 50% y 25% según promedio. El trámite suele realizarse semanas antes de finalizar el cuatrimestre por SISE.' WHERE question = 'Como funciona la beca academica';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca alimenticia?', answer = 'La beca alimenticia provee alimento diario en cafetería para estudiantes canalizados por Servicio Médico. Está sujeta a disponibilidad y se solicita durante el cuatrimestre.' WHERE question = 'Como funciona la beca alimenticia';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca continuidad?', answer = 'La beca continuidad apoya a estudiantes que cursaron estancias de TSU y continúan a Ingeniería o Licenciatura. La página publica descuentos de 50% o 25% según promedio y convocatoria.' WHERE question = 'Como funciona la beca continuidad';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca deportiva y cultural?', answer = 'La beca deportiva y cultural puede condonar 50% o 100% de inscripción y colegiatura para estudiantes que formen parte de grupos representativos deportivos o culturales, según convocatoria vigente.' WHERE question = 'Como funciona la beca deportiva y cultural';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca familiar?', answer = 'La beca familiar ofrece condonación del 50% en inscripción y colegiatura para estudiantes UTCJ con familiares directos inscritos en la institución. Se solicita al inicio de cada cuatrimestre durante reinscripción.' WHERE question = 'Como funciona la beca familiar';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca incluyente?', answer = 'La beca incluyente ofrece condonación del 50% en inscripción y colegiatura para estudiantes con discapacidad motriz, auditiva, de lenguaje o visual comprobable mediante diagnóstico médico.' WHERE question = 'Como funciona la beca incluyente';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca trabajador?', answer = 'La beca trabajador ofrece condonación del 100% en inscripción y colegiatura para estudiantes con familiares directos que sean trabajadores activos de la UTCJ, conforme a convocatoria vigente.' WHERE question = 'Como funciona la beca trabajador';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo funciona la beca transporte?', answer = 'La beca transporte da traslado gratuito para estudiantes inscritos en turno matutino que comprueben domicilio en el Valle de Juárez, desde Loma Blanca hasta Práxedis G. Guerrero. Se solicita al inicio del cuatrimestre.' WHERE question = 'Como funciona la beca transporte';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo imprimo mi formato de pago de reinscripción?', answer = 'Entra a https://alumnos.utcj.edu.mx con usuario y contraseña, ve a Menú Principal / Finanzas / Referencia Bancaria, presiona imprimir y realiza el pago con tu formato. La referencia es individual y no debe compartirse.' WHERE question = 'Como imprimo mi formato de pago de reinscripcion';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo inicio mi proceso de estadía?', answer = 'Como alumno, ingresa a SISE Alumnos, registra tu currículum, visualiza empresas y proyectos disponibles y da seguimiento al estado de tu trámite.' WHERE question = 'Como inicio mi proceso de estadia';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo me entero de convocatorias de movilidad?', answer = 'Las convocatorias de movilidad se difunden oficialmente por correo institucional. También puedes solicitar información al correo samantha_concha@utcj.edu.mx.' WHERE question = 'Como me entero de convocatorias de movilidad';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo solicito constancia historial certificado o credencial?', answer = 'Para solicitar documentos, primero paga en cajas del Edificio F en horario de 9:00 a.m. a 6:00 p.m.; después acude a Servicios Escolares con comprobante de Finanzas y credencial escolar u otra identificación oficial vigente.' WHERE question = 'Como solicito constancia historial certificado o credencial';
UPDATE public.chatbot_faq_entries SET question = '¿Cómo solicito reingreso a la UTCJ?', answer = 'Si causaste baja, reprobaste o estuviste fuera un cuatrimestre, solicita reingreso desde SISE en Menú principal / Escolares / Reingresos. Puedes elegir misma carrera, cambio de carrera, área o turno. Las fechas se consultan en calendario escolar.' WHERE question = 'Como solicito reingreso a la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Cuál es el horario de biblioteca?', answer = 'El horario publicado de biblioteca es lunes a viernes de 7:00 a.m. a 9:30 p.m.' WHERE question = 'Cual es el horario de biblioteca';
UPDATE public.chatbot_faq_entries SET question = '¿Cuál es la misión de la UTCJ?', answer = 'La UTCJ forma profesionistas líderes y competitivos mediante innovación académica, vinculación con el sector productivo y responsabilidad social, promoviendo valores como respeto a la dignidad, sustentabilidad y ética profesional.' WHERE question = 'Cual es la mision de la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Cuál es la visión de la UTCJ?', answer = 'La visión de la UTCJ es ser la Universidad Tecnológica número uno en México formando talento integral que genere desarrollo para la comunidad.' WHERE question = 'Cual es la vision de la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Cuáles son los requisitos de reinscripción?', answer = 'Para reinscripción se publican como requisitos: acreditar materias del periodo anterior, acreditar actividad extraescolar cuando aplique, no tener adeudos bibliotecarios, tener documentos requeridos entregados y realizar el pago bancario en fechas indicadas.' WHERE question = 'Cuales son los requisitos de reinscripcion';
UPDATE public.chatbot_faq_entries SET question = '¿Cuáles son los valores de la UTCJ?', answer = 'Los valores publicados por la UTCJ incluyen innovación, bien común, integridad, liderazgo, sustentabilidad, responsabilidad social, sostenibilidad, calidad, dignidad de la persona, inclusión y equidad.' WHERE question = 'Cuales son los valores de la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Cuándo abre la convocatoria para Canadá?', answer = 'La página de Movilidad indica que la apertura de convocatoria para la beca de Canadá se realiza cada mes de febrero.' WHERE question = 'Cuando abre la convocatoria para Canada';
UPDATE public.chatbot_faq_entries SET question = '¿Cuántas horas de estadía debo cumplir?', answer = 'La página publica 525 horas para TSU, 510 para Contaduría y 480 horas para Ingenierías/Licenciaturas excepto área de la salud.' WHERE question = 'Cuantas horas de estadia debo cumplir';
UPDATE public.chatbot_faq_entries SET question = '¿Cuánto cuestan los documentos escolares?', answer = 'La página de Servicios Escolares publica estos costos: constancia de estudios $39, historial académico $65, certificado parcial $262 y credencial escolar $65. Verifica vigencia directamente con Servicios Escolares antes de pagar.' WHERE question = 'Cuanto cuestan los documentos escolares';
UPDATE public.chatbot_faq_entries SET question = '¿Cuántos materiales puedo pedir prestados en biblioteca?', answer = 'El préstamo externo para comunidad UTCJ permite hasta 3 materiales por 3 días. La consulta interna en sala está abierta dentro de las instalaciones.' WHERE question = 'Cuantos materiales puedo pedir prestados en biblioteca';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto a biblioteca?', answer = 'Biblioteca publica el correo biblioteca@utcj.edu.mx, teléfono 656 649 0600 ext. 3821 y 3818. También aparece Edificio F y, para jefatura, Edificio D segundo piso.' WHERE question = 'Donde contacto a biblioteca';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto a Estadías?', answer = 'El área de Estadías publica como contacto a Nidia Fernández, correo nidia_fernandez@utcj.edu.mx, Edificio F, teléfono 656 649 0600 ext. 3836.' WHERE question = 'Donde contacto a Estadias';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto a Movilidad Estudiantil?', answer = 'Movilidad Estudiantil publica como contacto a Lic. Samantha Edith Concha Delgado, correo samantha_concha@utcj.edu.mx, Edificio A segundo piso, teléfono 656 649 0600 ext. 3883.' WHERE question = 'Donde contacto a Movilidad Estudiantil';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto a Psicopedagogía?', answer = 'La Unidad de Apoyo Psicopedagógico publica como contacto a Lic. Juan Javier Hernández, correo juan_jhernandez@utcj.edu.mx, Edificios H y Q, teléfono 656 649 0600 ext. 3804 y 3808.' WHERE question = 'Donde contacto a Psicopedagogia';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto a Servicio Médico?', answer = 'Servicio Médico publica el correo servicio_medico@utcj.edu.mx, Edificio C y teléfono 656 649 0600 ext. 3844.' WHERE question = 'Donde contacto a Servicio Medico';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde contacto al Departamento de Becas?', answer = 'El Departamento de Becas publica el correo becas@utcj.edu.mx, Edificio F y teléfono 656 649 0600 ext. 3926.' WHERE question = 'Donde contacto al Departamento de Becas';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde entro al correo institucional?', answer = 'El sitio oficial de UTCJ enlaza el Correo Institucional desde sus accesos rápidos. Puedes entrar desde https://login.utcj.edu.mx.' WHERE question = 'Donde entro al correo institucional';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde entro al SISE?', answer = 'El acceso a SISE aparece como enlace rápido del sitio UTCJ y apunta al portal de alumnos: https://alumnos.utcj.edu.mx. Si no tienes usuario o contraseña, Servicios Escolares indica acudir a la Subdirección de Sistemas con credencial escolar vigente.' WHERE question = 'Donde entro al SISE';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde está ubicada la UTCJ?', answer = 'La Universidad Tecnológica de Ciudad Juárez está ubicada en Av. Universidad Tecnológica No. 3051, Col. Lote Bravo II, Cd. Juárez, Chihuahua, C.P. 32695.' WHERE question = 'Donde esta ubicada la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde pido soporte técnico institucional?', answer = 'El sitio UTCJ lista Sistemas como Soporte Técnico dentro de servicios y recursos institucionales internos. Para problemas de acceso a SISE, Servicios Escolares indica acudir a Subdirección de Sistemas con credencial escolar vigente.' WHERE question = 'Donde pido soporte tecnico institucional';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde veo el calendario escolar?', answer = 'El calendario escolar 2025-2026 está publicado en https://www.utcj.edu.mx/calendario-escolar/ e incluye vacaciones, asuetos y fechas límite para trámites.' WHERE question = 'Donde veo el calendario escolar';
UPDATE public.chatbot_faq_entries SET question = '¿Dónde veo noticias eventos y convocatorias?', answer = 'El sitio UTCJ tiene enlaces rápidos a Noticias, Eventos y Convocatorias. También ofrece suscripción para recibir avisos, noticias, convocatorias, eventos y más por correo.' WHERE question = 'Donde veo noticias eventos y convocatorias';
UPDATE public.chatbot_faq_entries SET question = '¿En qué me puede apoyar Psicopedagogía?', answer = 'Puede apoyar en situaciones emocionales, estrés, ansiedad, estrategias de estudio, organización del tiempo, concentración, motivación, necesidades educativas específicas, adaptación universitaria y habilidades socioemocionales.' WHERE question = 'En que me puede apoyar Psicopedagogia';
UPDATE public.chatbot_faq_entries SET question = '¿Qué becas internas ofrece la UTCJ?', answer = 'El Departamento de Becas gestiona becas internas académicas, económicas, deportivas, culturales, alimenticias, de transporte, familiares y municipales. Normalmente se tramitan al inicio de cada cuatrimestre, según convocatoria y disponibilidad.' WHERE question = 'Que becas internas ofrece la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué carreras TSU ofrece la UTCJ?', answer = 'En la oferta TSU publicada aparecen: Contaduría, Mercadotecnia, Operaciones Logísticas y Comercio Exterior, Manufactura de Semiconductores, Nanotecnología, Procesos Productivos, Infraestructuras de Redes Digitales, Desarrollo de Software Multiplataforma, Automatización, Robótica, Sistemas de Manufactura Flexible, Energía Turbo-solar y Paramédico.' WHERE question = 'Que carreras TSU ofrece la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué convenios de movilidad menciona la UTCJ?', answer = 'La página de Movilidad menciona convenios vigentes con University of Regina en Saskatchewan, Canadá, y Alamo College en San Antonio, Texas.' WHERE question = 'Que convenios de movilidad menciona la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué es continuidad de estudios?', answer = 'Continuidad de Estudios está dirigida a estudiantes que concluyen TSU y desean ingresar a Ingeniería o Licenciatura.' WHERE question = 'Que es continuidad de estudios';
UPDATE public.chatbot_faq_entries SET question = '¿Qué es movilidad estudiantil UTCJ?', answer = 'Movilidad Estudiantil ofrece oportunidades de experiencias académicas y culturales en otros países, incluyendo estancias cortas, intercambios académicos, prácticas profesionales internacionales y convenios con instituciones.' WHERE question = 'Que es movilidad estudiantil UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué hace Apoyo Psicopedagógico?', answer = 'La Unidad de Apoyo Psicopedagógico brinda acompañamiento integral con orientación psicológica, académica y personal para favorecer bienestar emocional, aprendizaje, desarrollo humano, permanencia y éxito universitario.' WHERE question = 'Que hace Apoyo Psicopedagogico';
UPDATE public.chatbot_faq_entries SET question = '¿Qué hace Servicio Médico UTCJ?', answer = 'Servicio Médico promueve cultura de salud mediante atención primaria, estilos de vida saludables, urgencias médicas, canalización a nutrición, psicología u hospital, detección de diabetes e hipertensión y jornadas preventivas.' WHERE question = 'Que hace Servicio Medico UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué hace Servicios Escolares?', answer = 'Servicios Escolares atiende aspirantes y estudiantes en procesos de inscripción, reinscripción y trámites escolares. También expide credenciales, constancias, historiales, certificados, gestiona titulación y equivalencias.' WHERE question = 'Que hace Servicios Escolares';
UPDATE public.chatbot_faq_entries SET question = '¿Qué hago si no aparezco activo en SISE?', answer = 'Servicios Escolares indica estar pendiente del correo institucional o contactar a escolares@utcj.edu.mx si no apareces activo en SISE en el tiempo estimado después del pago.' WHERE question = 'Que hago si no aparezco activo en SISE';
UPDATE public.chatbot_faq_entries SET question = '¿Qué ingenierías ofrece la UTCJ?', answer = 'En la oferta publicada aparecen Ingeniería en Logística Internacional, Semiconductores, Mantenimiento Industrial, Nanotecnología, Industrial, Tecnologías de la Información e Innovación Digital, Mecatrónica y Energía y Desarrollo Sostenible.' WHERE question = 'Que ingenierias ofrece la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué licenciaturas ofrece la UTCJ?', answer = 'En la oferta publicada aparecen Licenciatura en Contaduría, Negocios y Mercadotecnia, Protección Civil y Terapia Física.' WHERE question = 'Que licenciaturas ofrece la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué posgrados ofrece la UTCJ?', answer = 'En la oferta publicada aparecen Maestría en Logística y Negocios Sustentables, Maestría en Ingeniería de Sistemas Industriales Sustentables y Especialidad en Semiconductores.' WHERE question = 'Que posgrados ofrece la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué servicios ofrece la biblioteca?', answer = 'Biblioteca ofrece préstamo externo, consulta interna, préstamo interbibliotecario, bases de datos, catálogos electrónicos, artículos, publicaciones, información del INEGI, internet, espacios de estudio, referencia, cómputo, copias e impresiones.' WHERE question = 'Que servicios ofrece la biblioteca';
UPDATE public.chatbot_faq_entries SET question = '¿Qué son las estadías en la UTCJ?', answer = 'Las estadías son una actividad curricular obligatoria donde el estudiante desarrolla un proyecto real en empresa, aplica conocimientos prácticos para titularse y recibe supervisión dual de universidad y empresa.' WHERE question = 'Que son las estadias en la UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Qué ventajas tiene el modelo de estudios UTCJ?', answer = 'El modelo ofrece dos títulos en un solo plan de estudios, experiencia práctica desde el primer día, estadías en empresas y formación adaptada a necesidades reales de la industria.' WHERE question = 'Que ventajas tiene el modelo de estudios UTCJ';
UPDATE public.chatbot_faq_entries SET question = '¿Servicio Médico ayuda con seguro facultativo?', answer = 'Sí. Servicio Médico apoya a estudiantes con el trámite y verificación de vigencia del seguro facultativo del Instituto Mexicano del Seguro Social.' WHERE question = 'Servicio Medico ayuda con seguro facultativo';

-- 3. Avisos ya guardados: solo los fragmentos fijos de la plataforma.
UPDATE public.notifications SET title = CASE title
    WHEN 'Justificacion enviada' THEN 'Justificación enviada'
    WHEN 'Justificacion aprobada' THEN 'Justificación aprobada'
    WHEN 'Justificacion rechazada' THEN 'Justificación rechazada'
    WHEN 'Justificacion requiere informacion' THEN 'Justificación requiere información'
    WHEN 'Justificacion recibida' THEN 'Justificación recibida'
    WHEN 'Informacion adicional recibida' THEN 'Información adicional recibida'
  END
WHERE title IN ('Justificacion enviada', 'Justificacion aprobada', 'Justificacion rechazada',
  'Justificacion requiere informacion', 'Justificacion recibida', 'Informacion adicional recibida');

UPDATE public.notifications
SET body = regexp_replace(body, '" quedo pendiente de revision\.$', '" quedó pendiente de revisión.')
WHERE body ~ '^Tu solicitud ".*" quedo pendiente de revision\.$';

UPDATE public.notifications
SET body = regexp_replace(
  regexp_replace(body, '" cambio a (Aprobada|Rechazada|Pendiente|En revision|Requiere informacion)\.$', '" cambió a \1.'),
  'cambió a Requiere informacion\.$', 'cambió a Requiere información.')
WHERE body ~ '^Tu solicitud ".*" cambio a (Aprobada|Rechazada|Pendiente|En revision|Requiere informacion)\.$';

UPDATE public.notifications
SET body = regexp_replace(body, ' respondio a la solicitud sobre "', ' respondió a la solicitud sobre "')
WHERE body ~ ' respondio a la solicitud sobre ".*"\.$';

UPDATE public.notifications
SET body = regexp_replace(body, ' se unio con el codigo ([A-Z0-9]{6})\.$', ' se unió con el código \1.')
WHERE body ~ ' se unio con el codigo [A-Z0-9]{6}\.$';

UPDATE public.notifications
SET body = 'Tu solicitud médica fue registrada y quedó pendiente de revisión.'
WHERE body = 'Tu solicitud medica fue registrada y quedo pendiente de revision.';

-- 4. Nombres y descripciones de los tipos de aviso (filtros y preferencias).
UPDATE public.notification_event_types SET label = 'Justificación creada', description = 'Aviso cuando una solicitud de justificación entra al flujo.' WHERE slug = 'justification.created';
UPDATE public.notification_event_types SET label = 'Información adicional enviada', description = 'Aviso al tutor cuando el alumno responde a una solicitud de información' WHERE slug = 'justification.info_provided';
UPDATE public.notification_event_types SET description = 'Aviso para tutores cuando un estudiante solicita acompañamiento.' WHERE slug = 'appointment.requested';
UPDATE public.notification_event_types SET description = 'Aviso cuando un caso requiere atención de un responsable.' WHERE slug = 'incident.assigned';
