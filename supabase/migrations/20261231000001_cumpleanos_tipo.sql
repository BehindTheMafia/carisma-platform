-- En una migración separada para confirmar el nuevo valor antes de usarlo en índices.
ALTER TYPE public.recordatorio_tipo ADD VALUE IF NOT EXISTS 'cumpleanos';
