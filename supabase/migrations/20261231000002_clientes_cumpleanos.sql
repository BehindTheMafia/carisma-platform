ALTER TABLE public.clientes ADD COLUMN IF NOT EXISTS fecha_nacimiento date;
ALTER TABLE public.clientes ADD CONSTRAINT clientes_fecha_nacimiento_valida
  CHECK (fecha_nacimiento IS NULL OR (
    isfinite(fecha_nacimiento) AND fecha_nacimiento >= DATE '0001-01-01'
    AND fecha_nacimiento <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Managua')::date
  ));

ALTER TABLE public.recordatorios ADD COLUMN IF NOT EXISTS fecha_evento date;
CREATE UNIQUE INDEX IF NOT EXISTS recordatorios_cumpleanos_cliente_fecha
  ON public.recordatorios (cliente_id, fecha_evento) WHERE tipo = 'cumpleanos';
ALTER TABLE public.recordatorios ADD CONSTRAINT recordatorios_cumpleanos_evento
  CHECK (tipo <> 'cumpleanos' OR (cliente_id IS NOT NULL AND fecha_evento IS NOT NULL
    AND fecha_programada = fecha_evento - 7));

CREATE OR REPLACE FUNCTION public.cumpleanos_en_anio(p_nacimiento date, p_anio integer)
RETURNS date LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
  SELECT make_date(p_anio, extract(month FROM p_nacimiento)::integer,
    least(extract(day FROM p_nacimiento)::integer,
      extract(day FROM (make_date(p_anio, extract(month FROM p_nacimiento)::integer, 1)
        + interval '1 month' - interval '1 day'))::integer));
$$;

-- Lista del mes completo, incluidos los cumpleaños que ya pasaron. Respeta el RLS de clientes.
CREATE OR REPLACE FUNCTION public.clientes_cumpleanos_mes(p_mes date)
RETURNS TABLE(id uuid, nombre text, fecha_nacimiento date, fecha_cumpleanos date, telefono text, whatsapp text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id, c.nombre, c.fecha_nacimiento,
    public.cumpleanos_en_anio(c.fecha_nacimiento, extract(year FROM p_mes)::integer), c.telefono, c.whatsapp
  FROM public.clientes c
  WHERE c.deleted_at IS NULL AND c.fecha_nacimiento IS NOT NULL
    AND extract(month FROM c.fecha_nacimiento) = extract(month FROM p_mes)
  ORDER BY 4, c.nombre, c.id;
$$;

-- Un aviso interno por cumpleaños anual. También recupera los próximos siete días
-- si la fecha se registra tarde o la sincronización diaria no se ejecutó.
CREATE OR REPLACE FUNCTION public.sync_recordatorios_cumpleanos(
  p_hoy date DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'America/Managua')::date
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_count integer;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated')
    AND NOT coalesce(public.is_staff(auth.uid()), false) THEN
    RAISE EXCEPTION 'Solo el personal autorizado puede sincronizar cumpleaños' USING ERRCODE = '42501';
  END IF;
  IF p_hoy IS NULL OR NOT isfinite(p_hoy) THEN
    RAISE EXCEPTION 'La fecha de sincronización es inválida';
  END IF;

  -- Cancela avisos obsoletos al corregir/quitar la fecha o eliminar al cliente.
  DELETE FROM public.recordatorios r USING public.clientes c
  WHERE r.tipo = 'cumpleanos' AND r.cliente_id = c.id AND (
    c.deleted_at IS NOT NULL OR c.fecha_nacimiento IS NULL
    OR (r.fecha_evento >= p_hoy AND r.fecha_evento IS DISTINCT FROM
      public.cumpleanos_en_anio(c.fecha_nacimiento, extract(year FROM r.fecha_evento)::integer))
  );

  INSERT INTO public.recordatorios (cliente_id, tipo, fecha_programada, fecha_evento, mensaje)
  SELECT c.id, 'cumpleanos', evento.fecha - 7, evento.fecha,
    '🎂 ' || c.nombre || ' estará de cumpleaños el ' || to_char(evento.fecha, 'DD/MM/YYYY') || '.'
    || chr(10) || chr(10) || 'Aviso interno para el equipo de TM RENT A CAR.'
    || chr(10) || 'Prepara con anticipación una promoción o un descuento personalizado para ' || c.nombre || '.'
    || CASE WHEN coalesce(nullif(c.whatsapp, ''), nullif(c.telefono, '')) IS NOT NULL
      THEN chr(10) || 'Contacto registrado: ' || coalesce(nullif(c.whatsapp, ''), nullif(c.telefono, '')) || '.' ELSE '' END
  FROM public.clientes c
  CROSS JOIN LATERAL (
    SELECT public.cumpleanos_en_anio(c.fecha_nacimiento, extract(year FROM p_hoy)::integer) AS fecha
    UNION ALL
    SELECT public.cumpleanos_en_anio(c.fecha_nacimiento, extract(year FROM p_hoy)::integer + 1)
  ) evento
  WHERE c.deleted_at IS NULL AND c.fecha_nacimiento IS NOT NULL
    AND evento.fecha BETWEEN p_hoy AND p_hoy + 7
  ON CONFLICT (cliente_id, fecha_evento) WHERE tipo = 'cumpleanos'
  DO UPDATE SET mensaje = EXCLUDED.mensaje
    WHERE public.recordatorios.mensaje IS DISTINCT FROM EXCLUDED.mensaje;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- La sincronización diaria existente conserva devoluciones y seguros.
ALTER FUNCTION public.sync_recordatorios() RENAME TO sync_recordatorios_operativos;
ALTER FUNCTION public.sync_recordatorios_operativos() SET search_path = '';
CREATE OR REPLACE FUNCTION public.sync_recordatorios()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Primero valida el acceso antes de ejecutar también los avisos operativos.
  RETURN public.sync_recordatorios_cumpleanos() + public.sync_recordatorios_operativos();
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_cliente_cumpleanos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.sync_recordatorios_cumpleanos();
  RETURN NEW;
END;
$$;
CREATE TRIGGER cliente_cumpleanos
AFTER INSERT OR UPDATE OF fecha_nacimiento, nombre, telefono, whatsapp, deleted_at ON public.clientes
FOR EACH ROW EXECUTE FUNCTION public.tg_cliente_cumpleanos();

REVOKE ALL ON FUNCTION public.sync_recordatorios_cumpleanos(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_recordatorios() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sync_recordatorios_operativos() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clientes_cumpleanos_mes(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tg_cliente_cumpleanos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_recordatorios_cumpleanos(date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sync_recordatorios() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clientes_cumpleanos_mes(date) TO authenticated, service_role;
