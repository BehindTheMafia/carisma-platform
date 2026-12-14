ALTER TABLE public.rentas
  ADD COLUMN IF NOT EXISTS horario_confirmado boolean NOT NULL DEFAULT false;

-- Las fechas antiguas guardadas sin hora representan el día civil en Nicaragua.
CREATE OR REPLACE FUNCTION public.fecha_hora_renta(fecha timestamptz, confirmado boolean)
RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN NOT confirmado AND (fecha AT TIME ZONE 'UTC')::time = time '00:00'
      THEN (fecha AT TIME ZONE 'UTC') AT TIME ZONE 'America/Managua'
    ELSE fecha
  END;
$$;

CREATE OR REPLACE FUNCTION public.buscar_renta_en_conflicto(
  vehiculo uuid, inicio timestamptz, devolucion timestamptz, omitir uuid DEFAULT NULL
)
RETURNS TABLE (folio text, fecha_inicio timestamptz, fecha_devolucion timestamptz, horario_confirmado boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT r.folio, r.fecha_inicio, r.fecha_devolucion, r.horario_confirmado
    FROM public.rentas r
    WHERE r.vehiculo_id = vehiculo
      AND r.id IS DISTINCT FROM omitir
      AND r.deleted_at IS NULL
      AND r.estado IN ('reservada', 'activa')
      AND public.fecha_hora_renta(r.fecha_inicio, r.horario_confirmado) < devolucion
      AND public.fecha_hora_renta(r.fecha_devolucion, r.horario_confirmado) > inicio
    ORDER BY r.fecha_inicio
    LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.buscar_renta_en_conflicto(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.buscar_renta_en_conflicto(uuid, timestamptz, timestamptz, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validar_disponibilidad_renta()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  inicio timestamptz := public.fecha_hora_renta(NEW.fecha_inicio, NEW.horario_confirmado);
  devolucion timestamptz := public.fecha_hora_renta(NEW.fecha_devolucion, NEW.horario_confirmado);
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.estado NOT IN ('reservada', 'activa') THEN
    RETURN NEW;
  END IF;

  IF devolucion <= inicio THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'La devolución debe ser posterior a la entrega';
  END IF;

  -- El bloqueo del vehículo serializa reservas simultáneas sobre la misma unidad.
  PERFORM 1 FROM public.vehiculos WHERE id = NEW.vehiculo_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.buscar_renta_en_conflicto(NEW.vehiculo_id, inicio, devolucion, NEW.id)) THEN
    RAISE EXCEPTION USING ERRCODE = '23P01',
      MESSAGE = 'El vehículo ya tiene una renta activa o reservada en ese horario';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validar_disponibilidad_renta ON public.rentas;
CREATE TRIGGER validar_disponibilidad_renta
  BEFORE INSERT OR UPDATE OF vehiculo_id, fecha_inicio, fecha_devolucion, horario_confirmado, estado, deleted_at
  ON public.rentas FOR EACH ROW
  EXECUTE FUNCTION public.validar_disponibilidad_renta();
