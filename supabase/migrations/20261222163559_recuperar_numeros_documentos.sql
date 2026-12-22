-- Consulta y recuperación explícita de números reservados para registros eliminados.
-- Las facturas y expedientes existentes (incluidos los históricos) conservan su número.
-- Tratamos las reservas antiguas como emitidas hasta que el personal las revise.
ALTER TABLE public.numeros_documento_usados
  ADD COLUMN IF NOT EXISTS usado_en_documento boolean NOT NULL DEFAULT true;

-- Las reservas de propietarios distintos se comparan correctamente incluso con UUID nulos.
CREATE OR REPLACE FUNCTION public.reservar_numero_documento(
  p_numero text, p_renta_id uuid, p_documento_id uuid
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clave text := public.clave_numero_documento(p_numero);
BEGIN
  IF v_clave = '' THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(20661123);

  IF EXISTS (
    SELECT 1 FROM public.numeros_documento_usados u
    WHERE u.clave = v_clave AND NOT (
      (p_renta_id IS NOT NULL AND (
        u.renta_id IS NOT DISTINCT FROM p_renta_id OR EXISTS (
          SELECT 1 FROM public.contratos c
          WHERE c.id = u.documento_id AND c.renta_id = p_renta_id
        )
      )) OR (p_documento_id IS NOT NULL AND u.documento_id IS NOT DISTINCT FROM p_documento_id)
    )
  ) OR EXISTS (
    SELECT 1 FROM public.rentas r
    WHERE public.clave_numero_documento(r.numero_oficial) = v_clave
      AND r.id IS DISTINCT FROM p_renta_id
  ) OR EXISTS (
    SELECT 1 FROM public.contratos c
    WHERE c.id IS DISTINCT FROM p_documento_id
      AND (p_renta_id IS NULL OR c.renta_id IS DISTINCT FROM p_renta_id)
      AND (
        (NOT (c.tipo = 'factura' AND coalesce(c.form_data->>'facturaModo', '') = 'conceptos')
          AND public.clave_numero_documento(c.form_data->>'docNum') = v_clave)
        OR (c.tipo = 'factura' AND public.clave_numero_documento(c.form_data->>'facturaNum') = v_clave)
        OR (c.tipo = 'factura' AND public.clave_numero_documento(c.numero) = v_clave)
      )
  ) THEN
    RAISE EXCEPTION 'El número % ya está utilizado por otra factura o expediente', p_numero
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.numeros_documento_usados (clave, renta_id, documento_id, usado_en_documento)
  VALUES (v_clave, p_renta_id, CASE WHEN p_renta_id IS NULL THEN p_documento_id ELSE NULL END,
    p_documento_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.contratos WHERE renta_id = p_renta_id))
  ON CONFLICT (clave) DO UPDATE SET usado_en_documento =
    public.numeros_documento_usados.usado_en_documento OR EXCLUDED.usado_en_documento;
END;
$$;

REVOKE ALL ON FUNCTION public.reservar_numero_documento(text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Un documento vinculado puede tener un número de factura distinto del expediente.
CREATE OR REPLACE FUNCTION public.tg_marcar_reserva_documento()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.renta_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(20661123);
    UPDATE public.numeros_documento_usados SET usado_en_documento = true
    WHERE renta_id = NEW.renta_id AND NOT usado_en_documento;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_marcar_reserva_documento() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS marcar_reserva_documento ON public.contratos;
CREATE TRIGGER marcar_reserva_documento
AFTER INSERT OR UPDATE OF renta_id ON public.contratos
FOR EACH ROW EXECUTE FUNCTION public.tg_marcar_reserva_documento();

CREATE OR REPLACE FUNCTION public.gestionar_numero_documento(
  p_numero text, p_liberar boolean DEFAULT false
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_clave text := public.clave_numero_documento(p_numero);
  v_reserva public.numeros_documento_usados%ROWTYPE;
  v_rentas uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff(auth.uid()) THEN
    RAISE EXCEPTION 'No tienes permiso para gestionar la numeración' USING ERRCODE = '42501';
  END IF;
  IF v_clave = '' THEN
    RAISE EXCEPTION 'Escribe un número de documento';
  END IF;

  IF p_liberar THEN
    -- Evita que aparezcan vínculos mientras se comprueba y libera el número.
    LOCK TABLE public.rentas, public.contratos, public.pagos, public.notas_debito, public.egresos
      IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    PERFORM pg_advisory_xact_lock(20661123);
  END IF;

  SELECT * INTO v_reserva FROM public.numeros_documento_usados WHERE clave = v_clave;
  SELECT ARRAY(
    SELECT r.id FROM public.rentas r
    WHERE public.clave_numero_documento(r.numero_oficial) = v_clave OR r.id = v_reserva.renta_id
  ) INTO v_rentas;

  IF EXISTS (
    SELECT 1 FROM public.rentas r WHERE r.id = ANY(v_rentas) AND r.deleted_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM public.contratos c
    WHERE c.id = v_reserva.documento_id OR c.renta_id = ANY(v_rentas)
      OR public.clave_numero_documento(c.numero) = v_clave
      OR (NOT (c.tipo = 'factura' AND coalesce(c.form_data->>'facturaModo', '') = 'conceptos')
        AND public.clave_numero_documento(c.form_data->>'docNum') = v_clave)
      OR (c.tipo = 'factura' AND public.clave_numero_documento(c.form_data->>'facturaNum') = v_clave)
  ) THEN
    RETURN 'ocupado';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.pagos p WHERE p.renta_id = ANY(v_rentas) OR p.contrato_id = v_reserva.documento_id
  ) OR EXISTS (
    SELECT 1 FROM public.notas_debito n WHERE n.renta_id = ANY(v_rentas)
  ) OR EXISTS (
    SELECT 1 FROM public.egresos e WHERE e.renta_id = ANY(v_rentas)
  ) THEN
    RETURN 'vinculado';
  END IF;

  IF v_reserva.clave IS NULL AND cardinality(v_rentas) = 0 THEN
    RETURN 'disponible';
  END IF;
  IF p_liberar IS NOT TRUE THEN
    RETURN 'recuperable';
  END IF;

  UPDATE public.rentas r SET numero_oficial = NULL
  WHERE r.id = ANY(v_rentas) AND r.deleted_at IS NOT NULL
    AND public.clave_numero_documento(r.numero_oficial) = v_clave;
  DELETE FROM public.numeros_documento_usados WHERE clave = v_clave;
  RETURN 'liberado';
END;
$$;

REVOKE ALL ON FUNCTION public.gestionar_numero_documento(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gestionar_numero_documento(text, boolean) TO authenticated;

-- Si una renta nueva se elimina antes de emitir documentos, recupera su número
-- automáticamente. Cualquier documento emitido exige recuperación explícita.
CREATE OR REPLACE FUNCTION public.tg_liberar_numero_renta_eliminada()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.numeros_documento_usados u
    WHERE u.clave = public.clave_numero_documento(NEW.numero_oficial)
      AND u.renta_id = NEW.id AND NOT u.usado_en_documento
  ) AND public.is_staff(auth.uid()) THEN
    BEGIN
      LOCK TABLE public.rentas, public.contratos, public.pagos, public.notas_debito, public.egresos
        IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      PERFORM pg_advisory_xact_lock(20661123);
      IF EXISTS (
        SELECT 1 FROM public.numeros_documento_usados u
        WHERE u.clave = public.clave_numero_documento(NEW.numero_oficial)
          AND u.renta_id = NEW.id AND NOT u.usado_en_documento
      ) THEN
        PERFORM public.gestionar_numero_documento(NEW.numero_oficial, true);
      END IF;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      -- Si existe una operación concurrente, el historial permite recuperarlo.
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_liberar_numero_renta_eliminada() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS liberar_numero_renta_eliminada ON public.rentas;
CREATE TRIGGER liberar_numero_renta_eliminada
AFTER UPDATE OF deleted_at ON public.rentas
FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION public.tg_liberar_numero_renta_eliminada();
