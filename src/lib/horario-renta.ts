const TIME_ZONE = "America/Managua";
const DAY_MS = 86_400_000;
const fechaLocal = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
});
const horaLocal = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const fechaVisible = new Intl.DateTimeFormat("es-NI", {
  timeZone: "UTC", day: "2-digit", month: "short", year: "numeric",
});

export type HorarioRentaGuardado = {
  fecha_inicio: string;
  fecha_devolucion: string;
  horario_confirmado: boolean;
};

export function hoyEnManagua(): string {
  return fechaLocal.format(new Date());
}

export function sumarDiasFecha(fecha: string, dias: number): string {
  return new Date(Date.parse(fecha) + dias * DAY_MS).toISOString().slice(0, 10);
}

export function horaRentaISO(fecha: string, hora: string): string | null {
  if (!fecha || !hora) return null;
  // Las horas del negocio se ingresan en Nicaragua (UTC−06:00).
  const instante = new Date(`${fecha}T${hora}:00-06:00`);
  return Number.isFinite(instante.getTime()) ? instante.toISOString() : null;
}

export function desglosarHorarioRenta(valor: string, confirmado: boolean) {
  const instante = new Date(valor);
  const iso = instante.toISOString();
  // El formulario anterior guardaba las fechas sin hora a medianoche UTC.
  if (!confirmado && iso.endsWith("T00:00:00.000Z")) {
    return { fecha: iso.slice(0, 10), hora: "" };
  }
  return { fecha: fechaLocal.format(instante), hora: horaLocal.format(instante) };
}

export function vencimientoRenta(valor: string, confirmado: boolean): number {
  const { fecha, hora } = desglosarHorarioRenta(valor, confirmado);
  return Date.parse(hora ? valor : horaRentaISO(fecha, "00:00")!);
}

export function mostrarHorarioRenta(valor: string, confirmado: boolean): string {
  const { fecha, hora } = desglosarHorarioRenta(valor, confirmado);
  const dia = fechaVisible.format(new Date(fecha));
  return hora ? `${dia}, ${hora}` : dia;
}

export function diasFacturablesRenta(inicio: string | null, devolucion: string | null): number {
  if (!inicio || !devolucion) return 0;
  const duracion = Date.parse(devolucion) - Date.parse(inicio);
  return duracion > 0 ? Math.ceil(duracion / DAY_MS) : 0;
}
