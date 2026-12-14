-- Una renta y sus documentos vinculados comparten importes, moneda y horario.
-- No reescribe datos históricos al instalarse: se sincronizan al guardar cambios.
ALTER TABLE public.rentas ADD COLUMN IF NOT EXISTS servicios_documento jsonb NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.preparar_totales_renta()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE pagado numeric; tasa numeric;
BEGIN
  IF NEW.horario_confirmado THEN
    NEW.dias := ceil(extract(epoch FROM (NEW.fecha_devolucion - NEW.fecha_inicio)) / 86400)::int;
  END IF;
  IF NEW.dias < 1 OR LEAST(NEW.tarifa, NEW.descuento, NEW.impuesto, NEW.extras, NEW.deposito) < 0 THEN
    RAISE EXCEPTION 'Los días y montos de la renta no son válidos';
  END IF;
  -- Un abono solo recalcula el estado: conserva los importes históricos si
  -- no se están editando los cargos de la renta.
  IF TG_OP = 'INSERT' OR ROW(NEW.dias, NEW.tarifa, NEW.extras, NEW.impuesto, NEW.descuento, NEW.total)
    IS DISTINCT FROM ROW(OLD.dias, OLD.tarifa, OLD.extras, OLD.impuesto, OLD.descuento, OLD.total) THEN
    NEW.subtotal := round(NEW.dias * NEW.tarifa, 2);
    NEW.total := NEW.subtotal + NEW.extras + NEW.impuesto - NEW.descuento;
  END IF;
  IF NEW.total < 0 THEN RAISE EXCEPTION 'El descuento supera el importe de la renta'; END IF;
  IF public.fecha_hora_renta(NEW.fecha_devolucion, NEW.horario_confirmado) <= public.fecha_hora_renta(NEW.fecha_inicio, NEW.horario_confirmado) THEN
    RAISE EXCEPTION 'La devolución debe ser posterior a la entrega';
  END IF;
  SELECT coalesce(c.tipo_cambio, 36.6243) INTO tasa FROM public.configuracion_empresa c LIMIT 1;
  tasa := coalesce(tasa, 36.6243);
  IF tasa <= 0 THEN RAISE EXCEPTION 'La tasa de cambio debe ser positiva'; END IF;
  SELECT coalesce(sum(CASE WHEN p.moneda = NEW.moneda THEN p.monto
    WHEN NEW.moneda::text = 'NIO' THEN p.monto * tasa ELSE p.monto / tasa END), 0)
    INTO pagado FROM public.pagos p WHERE p.renta_id = NEW.id AND p.estado = 'pagado' AND p.deleted_at IS NULL;
  NEW.estado_financiero := CASE WHEN pagado <= 0 THEN 'sin_pagar'::public.estado_financiero_tipo
    WHEN round(pagado, 2) >= NEW.total + NEW.deposito THEN 'pagada'::public.estado_financiero_tipo
    ELSE 'pago_parcial'::public.estado_financiero_tipo END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preparar_totales_renta BEFORE INSERT OR UPDATE OF dias, tarifa, descuento, impuesto, extras, deposito, total, moneda, fecha_inicio, fecha_devolucion, horario_confirmado
  ON public.rentas FOR EACH ROW EXECUTE FUNCTION public.preparar_totales_renta();

-- Los abonos mantienen su moneda original. Recalcular también el expediente
-- anterior cuando un pago cambia de renta; incluye eliminación y pagos mixtos.
CREATE OR REPLACE FUNCTION public.tg_renta_actualizar_estado_financiero()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.renta_id IS NOT NULL THEN
    UPDATE public.rentas SET total = total WHERE id = OLD.renta_id;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.renta_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.renta_id IS DISTINCT FROM OLD.renta_id) THEN
    UPDATE public.rentas SET total = total WHERE id = NEW.renta_id;
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;

CREATE OR REPLACE FUNCTION public.documento_actualiza_renta()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE f jsonb := NEW.form_data; r public.rentas%ROWTYPE; servicios jsonb; extra numeric := 0;
  campo text; cantidad numeric; precio numeric; inicio timestamptz; fin timestamptz;
BEGIN
  -- Evita el retorno al copiar datos de la renta hacia los documentos.
  IF pg_trigger_depth() > 1 OR NEW.renta_id IS NULL OR NEW.deleted_at IS NOT NULL OR NEW.estado::text <> 'emitido'
    OR NEW.tipo::text NOT IN ('contrato','factura') OR f->>'facturaModo' = 'conceptos' OR f IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.form_data IS NOT DISTINCT FROM OLD.form_data AND NEW.renta_id IS NOT DISTINCT FROM OLD.renta_id THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public.rentas WHERE id = NEW.renta_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No se encontró la renta vinculada'; END IF;
  servicios := coalesce(f, '{}') - ARRAY['cliente','clienteId','vehiculo','vehiculoId'];
  -- Solo los campos de servicios se conservan; no se duplican datos personales.
  SELECT coalesce(jsonb_object_agg(key, value), '{}') INTO servicios FROM jsonb_each(servicios)
    WHERE key IN ('hasOtrosServicios','choferDias','choferPrecio','choferLabel','viaticosDias','viaticosPrecio','viaticosLabel',
      'hospedajeDias','hospedajePrecio','hospedajeLabel','viajeDias','viajePrecio','viajeOrigen','viajeDestino','viajeHoraInicio','viajeHoraFin','extrasAdicionales');
  IF coalesce((f->>'hasOtrosServicios')::boolean, false) THEN
    FOREACH campo IN ARRAY ARRAY['chofer','viaticos','hospedaje','viaje'] LOOP
      cantidad := coalesce(nullif(f->>(campo || 'Dias'), '')::numeric, 0);
      precio := coalesce(nullif(f->>(campo || 'Precio'), '')::numeric, 0);
      IF cantidad < 0 OR precio < 0 THEN RAISE EXCEPTION 'Los servicios no pueden tener importes negativos'; END IF;
      extra := extra + round(cantidad * precio, 2);
    END LOOP;
  END IF;
  extra := extra + coalesce(nullif(f->>'extrasAdicionales', '')::numeric, 0);
  inicio := r.fecha_inicio; fin := r.fecha_devolucion;
  IF nullif(f->>'frec', '') IS NOT NULL AND nullif(f->>'fdev', '') IS NOT NULL THEN
    IF coalesce((f->>'horarioConfirmado')::boolean, true) THEN
      IF nullif(f->>'hrec', '') IS NULL OR nullif(f->>'hdev', '') IS NULL THEN RAISE EXCEPTION 'Completá las horas de entrega y devolución'; END IF;
      inicio := ((f->>'frec')::date + (f->>'hrec')::time) AT TIME ZONE 'America/Managua';
      fin := ((f->>'fdev')::date + (f->>'hdev')::time) AT TIME ZONE 'America/Managua';
    END IF;
  END IF;
  UPDATE public.rentas SET
    cliente_id = coalesce(nullif(f->>'clienteId','')::uuid, r.cliente_id),
    vehiculo_id = coalesce(nullif(f->>'vehiculoId','')::uuid, r.vehiculo_id),
    fecha_inicio = inicio, fecha_devolucion = fin,
    horario_confirmado = CASE WHEN inicio IS DISTINCT FROM r.fecha_inicio OR fin IS DISTINCT FROM r.fecha_devolucion THEN true ELSE r.horario_confirmado END,
    dias = coalesce(nullif(f->>'dias','')::int, r.dias),
    tarifa = coalesce(nullif(f->>'precio','')::numeric, r.tarifa),
    moneda = coalesce(nullif(f->>'moneda','')::public.moneda_tipo, r.moneda),
    deposito = coalesce(nullif(f->>'deposito','')::numeric, r.deposito),
    descuento = coalesce(nullif(f->>'descuento','')::numeric, r.descuento),
    impuesto = coalesce(nullif(f->>'impuesto','')::numeric, r.impuesto),
    extras = extra, servicios_documento = servicios
    WHERE id = r.id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.renta_actualiza_documentos()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE datos jsonb; c public.clientes%ROWTYPE; v public.vehiculos%ROWTYPE;
BEGIN
  IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.clientes WHERE id = NEW.cliente_id;
  SELECT * INTO v FROM public.vehiculos WHERE id = NEW.vehiculo_id;
  datos := '{"hasOtrosServicios":false,"choferDias":0,"choferPrecio":0,"viaticosDias":0,"viaticosPrecio":0,"hospedajeDias":0,"hospedajePrecio":0,"viajeDias":0,"viajePrecio":0}'::jsonb || NEW.servicios_documento || jsonb_build_object(
    'clienteId', NEW.cliente_id, 'vehiculoId', NEW.vehiculo_id,
    'cliente', c.nombre, 'ruc', c.documento, 'correo', coalesce(c.correo,''), 'telefono', coalesce(c.telefono,''), 'direccion', coalesce(c.direccion,''),
    'transmision', CASE WHEN v.transmision::text = 'manual' THEN 'Manual' WHEN v.transmision::text = 'automatica' THEN 'Automática' ELSE '' END,
    'tipoVehiculo', CASE lower(v.tipo_vehiculo)
      WHEN 'sedan' THEN 'Sedán' WHEN 'suv' THEN 'SUV' WHEN 'pickup' THEN 'Pickup' WHEN 'microbus' THEN 'Microbús'
      WHEN 'camion' THEN 'Camión' WHEN 'camion_2t' THEN 'Camión 2 toneladas' WHEN 'camion_3t' THEN 'Camión 3 toneladas'
      WHEN 'camion_5t' THEN 'Camión 5 toneladas' WHEN 'camion_8t' THEN 'Camión 8 toneladas' ELSE coalesce(v.tipo_vehiculo,'SUV') END,
    'vehiculo', concat_ws(' ',v.marca,v.modelo), 'modelo', concat_ws(' ',v.modelo,v.anio), 'placa', v.placa, 'color', coalesce(v.color,''),
    'frec', to_char(public.fecha_hora_renta(NEW.fecha_inicio, NEW.horario_confirmado) AT TIME ZONE 'America/Managua','YYYY-MM-DD'),
    'fdev', to_char(public.fecha_hora_renta(NEW.fecha_devolucion, NEW.horario_confirmado) AT TIME ZONE 'America/Managua','YYYY-MM-DD'),
    'hrec', CASE WHEN NOT NEW.horario_confirmado AND NEW.fecha_inicio = date_trunc('day', NEW.fecha_inicio AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN '' ELSE to_char(NEW.fecha_inicio AT TIME ZONE 'America/Managua','HH24:MI') END,
    'hdev', CASE WHEN NOT NEW.horario_confirmado AND NEW.fecha_devolucion = date_trunc('day', NEW.fecha_devolucion AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' THEN '' ELSE to_char(NEW.fecha_devolucion AT TIME ZONE 'America/Managua','HH24:MI') END,
    'horarioConfirmado', NEW.horario_confirmado, 'dias', NEW.dias, 'precio', NEW.tarifa, 'moneda', NEW.moneda,
    'deposito', NEW.deposito, 'descuento', NEW.descuento, 'impuesto', NEW.impuesto,
    'extrasAdicionales', coalesce((NEW.servicios_documento->>'extrasAdicionales')::numeric, CASE WHEN NEW.servicios_documento = '{}' THEN NEW.extras ELSE 0 END));
  UPDATE public.contratos SET form_data = coalesce(form_data, '{}') || datos, pdf_url = NULL
    WHERE renta_id = NEW.id AND deleted_at IS NULL AND estado::text = 'emitido'
      AND tipo::text IN ('contrato','factura','confirmacion')
      AND coalesce(form_data->>'facturaModo','renta') <> 'conceptos'
      AND form_data IS DISTINCT FROM coalesce(form_data, '{}') || datos;
  RETURN NEW;
END;
$$;
CREATE TRIGGER documento_actualiza_renta AFTER INSERT OR UPDATE OF form_data, renta_id ON public.contratos
  FOR EACH ROW EXECUTE FUNCTION public.documento_actualiza_renta();
CREATE TRIGGER renta_actualiza_documentos AFTER UPDATE OF cliente_id, vehiculo_id, fecha_inicio, fecha_devolucion, horario_confirmado,
  dias, tarifa, moneda, deposito, descuento, impuesto, extras, servicios_documento ON public.rentas
  FOR EACH ROW EXECUTE FUNCTION public.renta_actualiza_documentos();

-- Las correcciones del cliente o de la unidad también se reflejan en sus
-- documentos vigentes. Las fotos se consultan directamente desde el cliente.
CREATE OR REPLACE FUNCTION public.entidad_actualiza_documentos_renta()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'clientes' THEN
    UPDATE public.rentas SET cliente_id = cliente_id WHERE cliente_id = NEW.id AND deleted_at IS NULL;
  ELSE
    UPDATE public.rentas SET vehiculo_id = vehiculo_id WHERE vehiculo_id = NEW.id AND deleted_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cliente_actualiza_documentos AFTER UPDATE OF nombre, documento, correo, telefono, direccion ON public.clientes
  FOR EACH ROW EXECUTE FUNCTION public.entidad_actualiza_documentos_renta();
CREATE TRIGGER vehiculo_actualiza_documentos AFTER UPDATE OF marca, modelo, anio, placa, color, transmision, tipo_vehiculo ON public.vehiculos
  FOR EACH ROW EXECUTE FUNCTION public.entidad_actualiza_documentos_renta();

-- Al cerrar, eliminar o cambiar una renta, la flota conserva las otras reservas.
CREATE OR REPLACE FUNCTION public.tg_renta_estado_vehiculo()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE unidad uuid; ids uuid[];
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.estado IS NOT DISTINCT FROM OLD.estado
    AND NEW.vehiculo_id IS NOT DISTINCT FROM OLD.vehiculo_id AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN RETURN NEW; END IF;
  ids := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[NEW.vehiculo_id]
    WHEN TG_OP = 'DELETE' THEN ARRAY[OLD.vehiculo_id] ELSE ARRAY[OLD.vehiculo_id,NEW.vehiculo_id] END;
  FOR unidad IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
    UPDATE public.vehiculos v SET estado = CASE
      WHEN EXISTS (SELECT 1 FROM public.rentas r WHERE r.vehiculo_id=unidad AND r.deleted_at IS NULL AND r.estado='activa') THEN 'rentado'::public.vehiculo_estado
      WHEN EXISTS (SELECT 1 FROM public.rentas r WHERE r.vehiculo_id=unidad AND r.deleted_at IS NULL AND r.estado='reservada') THEN 'reservado'::public.vehiculo_estado
      ELSE 'disponible'::public.vehiculo_estado END
    WHERE v.id=unidad AND v.estado NOT IN ('mantenimiento','fuera_servicio');
  END LOOP;
  RETURN coalesce(NEW,OLD);
END;
$$;
DROP TRIGGER rentas_estado_vehiculo ON public.rentas;
CREATE TRIGGER rentas_estado_vehiculo AFTER INSERT OR UPDATE OR DELETE ON public.rentas
  FOR EACH ROW EXECUTE FUNCTION public.tg_renta_estado_vehiculo();
