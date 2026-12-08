-- La cola de correos se procesaba llamando a la Edge Function del proyecto en
-- la nube. Con SyncUT corriendo en el equipo anfitrion, pg_cron debe llamar a
-- la funcion local.
--
-- La URL y el token viven en Vault (no en la migracion) y los escribe
-- scripts/lan/start-lan.ps1:
--   email_queue_function_url  -> http://supabase_kong_SyncUT:8000/functions/v1/process-email-queue
--   email_queue_trigger_token -> mismo valor que EMAIL_QUEUE_TRIGGER_TOKEN de la funcion
-- Si falta alguno de los dos, la tarea no hace nada en lugar de llamar a una
-- URL equivocada.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;

SELECT cron.unschedule('process-email-queue-every-minute')
WHERE EXISTS (
  SELECT 1
  FROM cron.job
  WHERE jobname = 'process-email-queue-every-minute'
);

SELECT cron.schedule(
  'process-email-queue-every-minute',
  '* * * * *',
  $$
  WITH settings AS (
    SELECT
      (SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'email_queue_function_url'
        ORDER BY created_at DESC LIMIT 1) AS url,
      (SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'email_queue_trigger_token'
        ORDER BY created_at DESC LIMIT 1) AS token
  )
  SELECT net.http_post(
    url := settings.url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || settings.token
    ),
    body := '{}'::jsonb
  ) AS request_id
  FROM settings
  WHERE settings.url IS NOT NULL AND settings.token IS NOT NULL;
  $$
);
