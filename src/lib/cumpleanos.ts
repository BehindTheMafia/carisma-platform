import { hoyEnManagua } from "./horario-renta.ts";

export type Cumpleanero = {
  id: string;
  nombre: string;
  fecha_nacimiento: string;
  fecha_cumpleanos: string;
  telefono: string | null;
  whatsapp: string | null;
};

export function fechaNacimientoValida(valor: unknown, hoy = hoyEnManagua()): boolean {
  if (valor === "" || valor === null || valor === undefined) return true;
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(valor) || valor.slice(0, 4) === "0000") return false;
  const fecha = new Date(`${valor}T00:00:00Z`);
  return Number.isFinite(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor && valor <= hoy;
}

/** El 29 de febrero se celebra el 28 en los años que no son bisiestos. */
export function cumpleanosEnAnio(nacimiento: string, anio: number): string {
  const mes = Number(nacimiento.slice(5, 7));
  const dia = Number(nacimiento.slice(8, 10));
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return `${anio}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimoDia)).padStart(2, "0")}`;
}

export function proximoCumpleanos(nacimiento: string, hoy = hoyEnManagua()): string {
  const anio = Number(hoy.slice(0, 4));
  const fecha = cumpleanosEnAnio(nacimiento, anio);
  return fecha >= hoy ? fecha : cumpleanosEnAnio(nacimiento, anio + 1);
}

export function mostrarFechaCumpleanos(fecha: string): string {
  return new Intl.DateTimeFormat("es-NI", {
    timeZone: "UTC", day: "numeric", month: "long",
  }).format(new Date(`${fecha}T00:00:00Z`));
}

export function mostrarFechaNacimiento(fecha: string | null | undefined): string {
  if (!fecha) return "Sin registrar";
  return new Intl.DateTimeFormat("es-NI", {
    timeZone: "UTC", day: "2-digit", month: "long", year: "numeric",
  }).format(new Date(`${fecha}T00:00:00Z`));
}

export function nombreMesCumpleanos(mes: string): string {
  return new Intl.DateTimeFormat("es-NI", {
    timeZone: "UTC", month: "long", year: "numeric",
  }).format(new Date(`${mes}-01T00:00:00Z`));
}

export function resumenCumpleanosMes(cumpleaneros: Cumpleanero[], mes: string): string {
  const titulo = `Cumpleañeros de ${nombreMesCumpleanos(mes)} — TM RENT A CAR`;
  if (!cumpleaneros.length) return `${titulo}\n\nNo hay clientes con cumpleaños registrados para este mes.`;
  const lista = [...cumpleaneros]
    .sort((a, b) => a.fecha_cumpleanos.localeCompare(b.fecha_cumpleanos) || a.nombre.localeCompare(b.nombre, "es"))
    .map((cliente) => `• ${cliente.nombre}: ${mostrarFechaCumpleanos(cliente.fecha_cumpleanos)}.`);
  return [titulo, "", ...lista, "", "Aviso interno para el equipo: prepara las promociones o descuentos personalizados que quieras ofrecer a estos clientes."].join("\n");
}
