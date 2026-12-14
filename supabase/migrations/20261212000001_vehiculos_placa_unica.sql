-- Las placas identifican a los vehículos aunque se escriban con espacios o minúsculas.
CREATE UNIQUE INDEX vehiculos_placa_normalizada_uidx
  ON public.vehiculos (upper(regexp_replace(placa, '[[:space:]]+', '', 'g')));

ALTER TABLE public.vehiculos
  DROP CONSTRAINT IF EXISTS vehiculos_placa_key,
  DROP CONSTRAINT IF EXISTS vehiculos_codigo_key,
  DROP CONSTRAINT IF EXISTS vehiculos_vin_key;
