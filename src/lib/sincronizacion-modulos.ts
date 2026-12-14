import type { QueryClient } from "@tanstack/react-query";

// Las listas, selectores y resúmenes comparten entidades. Una escritura invalida
// sus lecturas relacionadas, incluso las vistas inactivas que se abrirán después.
// Los formularios de edición y la sesión se mantienen fuera para conservar borradores.
const lecturasCompartidas = new Set([
  "customers", "customer-profile", "clientes-renta-form", "clientes-contrato", "clientes-select",
  "cedula-fotos", "damage-report-clientes", "damage-report-vehiculos", "options",
  "vehiculos-fleet", "vehiculos-renta-form", "vehiculos-contrato", "vehiculos-lista", "vehiculos-list-select",
  "landing-vehiculos", "landing-rented", "disponibilidad-renta", "calendario-v2",
  "rentas-list", "renta-detail", "rentas-para-vincular", "rentas-select", "renta-log",
  "contratos", "contrato-renta", "documentos-renta", "documentos-renta-full", "historial", "historial-contratos", "facturas-select",
  "pagos", "pagos-renta", "pagos-renta-flujo", "pagos-factura-conceptos", "pagos-nota-debito", "pagos-notas-list",
  "seguros", "mantenimientos", "recordatorios", "inspecciones",
  "notas-debito", "egresos", "egresos-renta", "movements-table", "reportes-summary-v2", "reportes", "dashboard",
]);

export function invalidarModulos(client: QueryClient): Promise<void> {
  return client.invalidateQueries({ predicate: ({ queryKey }) => lecturasCompartidas.has(String(queryKey[0])) });
}
