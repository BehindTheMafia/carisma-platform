import { useState, useEffect, useId, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { logRentaEvent } from "@/lib/renta-log";
import { formatCurrency } from "@/lib/format";
import {
  desglosarHorarioRenta, diasFacturablesRenta, horaRentaISO, hoyEnManagua,
  mostrarHorarioRenta, sumarDiasFecha, vencimientoRenta, type HorarioRentaGuardado,
} from "@/lib/horario-renta";

type ClienteOption = { id: string; nombre: string; documento: string };
type VehiculoOption = { id: string; codigo: string; placa: string; marca: string; modelo: string; estado: string; tarifa_diaria: number; moneda: "USD" | "NIO"; clasificacion: string; costo_subarriendo: number };

export type RentaFormData = {
  cliente_id: string;
  vehiculo_id: string;
  fecha_inicio: string;
  hora_inicio: string;
  fecha_devolucion: string;
  hora_devolucion: string;
  dias: number;
  tarifa: number;
  tarifa_subarriendo: number;
  moneda: "NIO" | "USD";
  deposito: number;
  descuento: number;
  extras: number;
  impuesto: number;
  estado: "cotizacion" | "reservada" | "activa" | "finalizada" | "cancelada";
  observaciones: string;
};

interface RentaFormProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (rentaId: string) => void;
  defaultClienteId?: string;
  rentaId?: string;
}

const emptyForm = (fecha = hoyEnManagua()): RentaFormData => ({
  cliente_id: "",
  vehiculo_id: "",
  fecha_inicio: fecha,
  hora_inicio: "08:00",
  fecha_devolucion: sumarDiasFecha(fecha, 1),
  hora_devolucion: "08:00",
  dias: 1,
  tarifa: 0,
  tarifa_subarriendo: 0,
  moneda: "NIO",
  deposito: 0,
  descuento: 0,
  extras: 0,
  impuesto: 0,
  estado: "reservada",
  observaciones: "",
});

export function RentaForm({ open, onClose, onSuccess, defaultClienteId, rentaId }: RentaFormProps) {
  const [form, setForm] = useState<RentaFormData>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [horarioOriginal, setHorarioOriginal] = useState<(HorarioRentaGuardado & { dias: number }) | null>(null);
  const [editVehiculo, setEditVehiculo] = useState<VehiculoOption | null>(null);
  const prevVehiculoId = useRef("");
  const savingRef = useRef(false);
  const id = useId();

  const isEdit = !!rentaId;
  const reservaVehiculo = form.estado === "reservada" || form.estado === "activa";
  const inicioOriginal = horarioOriginal && desglosarHorarioRenta(horarioOriginal.fecha_inicio, horarioOriginal.horario_confirmado);
  const devolucionOriginal = horarioOriginal && desglosarHorarioRenta(horarioOriginal.fecha_devolucion, horarioOriginal.horario_confirmado);
  const mismoHorario = !!horarioOriginal
    && inicioOriginal?.fecha === form.fecha_inicio && inicioOriginal.hora === form.hora_inicio
    && devolucionOriginal?.fecha === form.fecha_devolucion && devolucionOriginal.hora === form.hora_devolucion;

  const inicio = mismoHorario
    ? new Date(vencimientoRenta(horarioOriginal.fecha_inicio, horarioOriginal.horario_confirmado)).toISOString()
    : horaRentaISO(form.fecha_inicio, form.hora_inicio);
  const devolucion = mismoHorario
    ? new Date(vencimientoRenta(horarioOriginal.fecha_devolucion, horarioOriginal.horario_confirmado)).toISOString()
    : horaRentaISO(form.fecha_devolucion, form.hora_devolucion);
  const diasCalculados = diasFacturablesRenta(inicio, devolucion);
  const fechasValidas = diasCalculados > 0;
  const diasCobro = mismoHorario ? horarioOriginal.dias : diasCalculados;

  const handleDiasChange = (value: string) => {
    if (value === "") {
      setForm((prev) => ({ ...prev, dias: 0 }));
      return;
    }
    const n = Math.floor(Number(value));
    if (!Number.isSafeInteger(n) || n < 1 || n > 36500) return;
    setForm((prev) => ({
      ...prev,
      dias: n,
      fecha_devolucion: prev.fecha_inicio ? sumarDiasFecha(prev.fecha_inicio, n) : prev.fecha_devolucion,
      hora_devolucion: prev.hora_inicio,
    }));
  };

  const { data: clientes = [] } = useQuery({
    queryKey: ["clientes-renta-form"],
    queryFn: async () => {
      const { data } = await supabase
        .from("clientes")
        .select("id, nombre, documento")
        .is("deleted_at", null)
        .order("nombre");
      return (data ?? []) as ClienteOption[];
    },
    enabled: open,
  });

  const { data: vehiculos = [] } = useQuery({
    queryKey: ["vehiculos-renta-form"],
    queryFn: async () => {
      const { data } = await supabase
        .from("vehiculos")
        .select("id, codigo, placa, marca, modelo, estado, tarifa_diaria, moneda, clasificacion, costo_subarriendo")
        .is("deleted_at", null)
        .in("estado", ["disponible", "reservado", "rentado"])
        .order("marca");
      return (data ?? []) as VehiculoOption[];
    },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      prevVehiculoId.current = "";
      setForm({
        ...emptyForm(),
        cliente_id: defaultClienteId ?? "",
      });
      setEditVehiculo(null);
      setHorarioOriginal(null);
      setLoadingEdit(false);
    }
  }, [open, defaultClienteId]);

  useEffect(() => {
    if (!open || !rentaId) return;
    const controller = new AbortController();
    setLoadingEdit(true);
    supabase
      .from("rentas")
      .select(
        "cliente_id, vehiculo_id, fecha_inicio, fecha_devolucion, horario_confirmado, dias, tarifa, tarifa_subarriendo, moneda, deposito, descuento, extras, impuesto, estado, observaciones, vehiculos(tarifa_diaria, moneda, clasificacion, costo_subarriendo, codigo, placa, marca, modelo, estado)",
      )
      .eq("id", rentaId)
      .abortSignal(controller.signal)
      .single()
      .then(({ data, error }) => {
        if (controller.signal.aborted) return;
        if (error || !data) {
          toast.error("No se pudo cargar la renta");
          setLoadingEdit(false);
          return;
        }
        const v = data.vehiculos as unknown as {
          tarifa_diaria: number;
          moneda: "USD" | "NIO";
          clasificacion: string;
          costo_subarriendo: number;
          codigo: string;
          placa: string;
          marca: string;
          modelo: string;
          estado: string;
        } | null;
        // Mark vehiculo as already processed so the vehicle-change effect
        // does NOT fire and overwrite the saved tarifa with the vehicle's
        // current tarifa_diaria (which may differ from what was agreed at
        // the time the renta was created).
        prevVehiculoId.current = data.vehiculo_id;
        const entrega = desglosarHorarioRenta(data.fecha_inicio, data.horario_confirmado);
        const retorno = desglosarHorarioRenta(data.fecha_devolucion, data.horario_confirmado);
        setHorarioOriginal({
          fecha_inicio: data.fecha_inicio,
          fecha_devolucion: data.fecha_devolucion,
          horario_confirmado: data.horario_confirmado,
          dias: data.dias,
        });
        setForm((prev) => ({
          ...prev,
          cliente_id: data.cliente_id,
          vehiculo_id: data.vehiculo_id,
          fecha_inicio: entrega.fecha,
          hora_inicio: entrega.hora,
          fecha_devolucion: retorno.fecha,
          hora_devolucion: retorno.hora,
          dias: data.dias,
          tarifa: data.tarifa,
          tarifa_subarriendo: data.tarifa_subarriendo,
          moneda: data.moneda,
          deposito: data.deposito,
          descuento: data.descuento,
          extras: data.extras,
          impuesto: data.impuesto,
          estado: data.estado,
          observaciones: data.observaciones ?? "",
        }));
        if (v) {
          setEditVehiculo({
            id: data.vehiculo_id,
            codigo: v.codigo,
            placa: v.placa,
            marca: v.marca,
            modelo: v.modelo,
            estado: v.estado,
            tarifa_diaria: v.tarifa_diaria,
            moneda: v.moneda,
            clasificacion: v.clasificacion,
            costo_subarriendo: v.costo_subarriendo,
          });
        }
        setLoadingEdit(false);
      });
    return () => controller.abort();
  }, [open, rentaId]);

  useEffect(() => {
    setForm((prev) => prev.dias === diasCobro ? prev : { ...prev, dias: diasCobro });
  }, [diasCobro, inicio, devolucion]);

  const allVehiculos = useMemo(() => {
    if (!editVehiculo) return vehiculos;
    return vehiculos.some((v) => v.id === editVehiculo.id) ? vehiculos : [...vehiculos, editVehiculo];
  }, [vehiculos, editVehiculo]);

  const disponibilidad = useQuery({
    queryKey: ["disponibilidad-renta", form.vehiculo_id, inicio, devolucion, rentaId],
    queryFn: async () => {
      if (!inicio || !devolucion) return null;
      const { data, error } = await supabase.rpc("buscar_renta_en_conflicto", {
        vehiculo: form.vehiculo_id, inicio, devolucion, omitir: rentaId,
      });
      if (error) throw error;
      return data?.[0] ?? null;
    },
    enabled: open && !!form.vehiculo_id && fechasValidas && reservaVehiculo,
    retry: false,
    staleTime: 0,
  });

  useEffect(() => {
    if (!form.vehiculo_id || prevVehiculoId.current === form.vehiculo_id) return;
    prevVehiculoId.current = form.vehiculo_id;
    const v = allVehiculos.find((x) => x.id === form.vehiculo_id);
    if (!v) return;
    setForm((prev) => {
      const next = { ...prev };
      if (v.tarifa_diaria > 0) next.tarifa = v.tarifa_diaria;
      next.moneda = v.moneda;
      if (v.clasificacion === "subrentado") next.tarifa_subarriendo = v.costo_subarriendo;
      return next;
    });
  }, [form.vehiculo_id, allVehiculos]);

  const update = (field: keyof RentaFormData, value: unknown) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async () => {
    if (savingRef.current || loadingEdit) return;
    if (!form.cliente_id) { toast.error("Seleccioná un cliente"); return; }
    if (!form.vehiculo_id) { toast.error("Seleccioná un vehículo"); return; }
    if (!inicio || !devolucion) { toast.error("Completá las fechas y horas de entrega y devolución"); return; }
    if (!fechasValidas) { toast.error("La devolución debe ser posterior a la entrega"); return; }

    const subtotal = diasCobro * form.tarifa;
    // Depósito is a separate guarantee field, not added to the rental total
    const total = subtotal + form.extras + form.impuesto - form.descuento;
    if (total < 0) { toast.error("El descuento supera el importe de la renta"); return; }

    const payload = {
      cliente_id: form.cliente_id,
      vehiculo_id: form.vehiculo_id,
      fecha_inicio: mismoHorario ? horarioOriginal.fecha_inicio : inicio,
      fecha_devolucion: mismoHorario ? horarioOriginal.fecha_devolucion : devolucion,
      horario_confirmado: mismoHorario ? horarioOriginal.horario_confirmado : true,
      dias: diasCobro,
      tarifa: form.tarifa,
      tarifa_subarriendo: form.tarifa_subarriendo,
      subtotal,
      descuento: form.descuento,
      extras: form.extras,
      impuesto: form.impuesto,
      deposito: form.deposito,
      total,
      moneda: form.moneda,
      estado: form.estado,
      observaciones: form.observaciones || null,
    };

    savingRef.current = true;
    setSaving(true);
    try {
      if (reservaVehiculo) {
        const { data: ocupada, error } = await disponibilidad.refetch();
        if (error) { toast.error("No se pudo comprobar la disponibilidad. Intentá de nuevo."); return; }
        if (ocupada) { toast.error(`El vehículo ya tiene la renta ${ocupada.folio} en ese horario`); return; }
      }

      if (rentaId) {
        const { error } = await supabase.from("rentas").update(payload).eq("id", rentaId);
        if (error) throw error;
        await logRentaEvent(rentaId, "renta_editada", "Datos de la renta actualizados");
        toast.success("Renta actualizada exitosamente");
        onSuccess(rentaId);
      } else {
        const { data, error } = await supabase.from("rentas").insert(payload).select("id").single();
        if (error) throw error;
        toast.success("Renta creada exitosamente");
        onSuccess(data.id);
      }
    } catch (error) {
      const mensaje = error && typeof error === "object" && "message" in error ? error.message : "Intentá de nuevo.";
      toast.error(`No se pudo guardar la renta. ${mensaje}`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const clienteOptions = clientes.map((c) => ({
    value: c.id,
    label: `${c.nombre} (${c.documento})`,
  }));

  const vehiculoOptions = allVehiculos.map((v) => ({
    value: v.id,
    label: `${v.marca} ${v.modelo} — ${v.placa} (${v.estado === "rentado" ? "rentado actualmente" : v.estado === "reservado" ? "reservado" : "disponible"})`,
  }));

  const selectedVehiculo = allVehiculos.find((v) => v.id === form.vehiculo_id);
  const isSubrentado = selectedVehiculo?.clasificacion === "subrentado";

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !savingRef.current) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Editar Renta" : "Nueva Renta"}</DialogTitle>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-2">
          <div className="sm:col-span-2 space-y-1.5">
            <Label>Cliente</Label>
            <Combobox
              options={clienteOptions}
              value={form.cliente_id}
              onSelect={(v) => update("cliente_id", v)}
              placeholder="Buscar cliente..."
              searchPlaceholder="Buscar por nombre o documento..."
              emptyText="Sin resultados"
            />
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <Label>Vehículo</Label>
            <Combobox
              options={vehiculoOptions}
              value={form.vehiculo_id}
              onSelect={(v) => update("vehiculo_id", v)}
              placeholder="Buscar vehículo..."
              searchPlaceholder="Buscar por marca, modelo o placa..."
              emptyText="Sin resultados"
            />
            {selectedVehiculo?.estado === "rentado" && (
              <p className="text-xs text-muted-foreground">Este vehículo está rentado ahora. Podés programar otra renta en un horario libre.</p>
            )}
            {reservaVehiculo && form.vehiculo_id && fechasValidas && disponibilidad.isPending && (
              <p className="text-xs text-muted-foreground" role="status">Comprobando disponibilidad...</p>
            )}
            {reservaVehiculo && form.vehiculo_id && fechasValidas && disponibilidad.isError && (
              <p className="text-xs text-destructive" role="alert">No se pudo consultar la disponibilidad. Intentá de nuevo.</p>
            )}
            {reservaVehiculo && disponibilidad.data && (
              <p className="text-xs text-destructive" role="alert">
                No disponible: renta {disponibilidad.data.folio} del {mostrarHorarioRenta(disponibilidad.data.fecha_inicio, disponibilidad.data.horario_confirmado)} al {mostrarHorarioRenta(disponibilidad.data.fecha_devolucion, disponibilidad.data.horario_confirmado)}. Elegí otro horario.
              </p>
            )}
            {isSubrentado && (
              <p className="rounded-md border border-gold/30 bg-gold/10 px-2.5 py-1.5 text-xs">
                Vehículo <span className="font-medium">subrentado</span> — Tarifa diaria:{" "}
                <span className="font-semibold">{formatCurrency(selectedVehiculo.tarifa_diaria, form.moneda)}</span>
              </p>
            )}
          </div>

          {isSubrentado && (
            <div className="sm:col-span-2 space-y-1.5">
              <Label>Tarifa subrenta (diaria)</Label>
              <Input
                type="number"
                step="0.01"
                min={0}
                value={form.tarifa_subarriendo || ""}
                onChange={(e) => update("tarifa_subarriendo", Number(e.target.value))}
                placeholder="Costo diario pagado al dueño del vehículo"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-fecha-inicio`}>Fecha de entrega</Label>
            <Input id={`${id}-fecha-inicio`} type="date" value={form.fecha_inicio}
              onChange={(e) => update("fecha_inicio", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-hora-inicio`}>Hora de entrega</Label>
            <Input id={`${id}-hora-inicio`} type="time" value={form.hora_inicio}
              onChange={(e) => update("hora_inicio", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-fecha-devolucion`}>Fecha de devolución</Label>
            <Input id={`${id}-fecha-devolucion`} type="date" min={form.fecha_inicio} value={form.fecha_devolucion}
              onChange={(e) => update("fecha_devolucion", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-hora-devolucion`}>Hora de devolución</Label>
            <Input id={`${id}-hora-devolucion`} type="time" value={form.hora_devolucion}
              onChange={(e) => update("hora_devolucion", e.target.value)} />
          </div>
          {inicio && devolucion && !fechasValidas && (
            <p role="alert" className="text-xs text-destructive sm:col-span-2">
              La devolución debe ser posterior a la entrega. Si es el mismo día, elegí una hora más tarde.
            </p>
          )}

          <div className="space-y-1.5">
            <Label>Días</Label>
            <Input
              type="number"
              min={1}
              value={form.dias || ""}
              onChange={(e) => handleDiasChange(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Tarifa diaria</Label>
            <Input
              type="number"
              step="0.01"
              value={form.tarifa || ""}
              onChange={(e) => update("tarifa", Number(e.target.value))}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Moneda</Label>
            <Select value={form.moneda} onValueChange={(v) => update("moneda", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="NIO">NIO (Córdobas)</SelectItem>
                <SelectItem value="USD">USD (Dólares)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Depósito</Label>
            <Input
              type="number"
              step="0.01"
              value={form.deposito || ""}
              onChange={(e) => update("deposito", Number(e.target.value))}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Descuento</Label>
            <Input
              type="number"
              step="0.01"
              value={form.descuento || ""}
              onChange={(e) => update("descuento", Number(e.target.value))}
            />
          </div>

          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select value={form.estado} onValueChange={(v) => update("estado", v as RentaFormData["estado"])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cotizacion">Cotización</SelectItem>
                <SelectItem value="reservada">Reservada</SelectItem>
                <SelectItem value="activa">Activa</SelectItem>
                <SelectItem value="finalizada">Finalizada</SelectItem>
                <SelectItem value="cancelada">Cancelada</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="sm:col-span-2 space-y-1.5">
            <Label>Observaciones</Label>
            <Textarea
              value={form.observaciones}
              onChange={(e) => update("observaciones", e.target.value)}
              rows={3}
              placeholder="Notas adicionales..."
            />
          </div>

          {(form.extras > 0 || form.impuesto > 0) && (
            <p className="sm:col-span-2 text-xs text-muted-foreground">Servicios y otros cargos: {formatCurrency(form.extras, form.moneda)} · Impuesto: {formatCurrency(form.impuesto, form.moneda)}. Se conservan los importes del documento vinculado.</p>
          )}
          {form.cliente_id && form.vehiculo_id && diasCobro > 0 && fechasValidas && (
            <div className="sm:col-span-2 rounded-lg border bg-muted/30 p-3 text-sm">
              <span className="text-muted-foreground">Subtotal: </span>
              <span className="font-medium">
                {(diasCobro * form.tarifa).toLocaleString("es-NI", { minimumFractionDigits: 2 })}
              </span>
              <span className="text-muted-foreground mx-2">|</span>
              <span className="text-muted-foreground">Total: </span>
              <span className="font-semibold">
                {(diasCobro * form.tarifa + form.extras + form.impuesto - form.descuento).toLocaleString("es-NI", { minimumFractionDigits: 2 })}
              </span>
              <span className="ml-1 text-xs text-muted-foreground">{form.moneda}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={handleSave} disabled={saving || loadingEdit || (reservaVehiculo && !!form.vehiculo_id && fechasValidas && (disponibilidad.isPending || !!disponibilidad.data))}>
            {(saving || loadingEdit) && <Loader2 className="size-3.5 animate-spin mr-1.5" />}
            {isEdit ? "Guardar Cambios" : "Crear Renta"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
