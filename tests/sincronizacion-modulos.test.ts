import test from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { invalidarModulos } from "../src/lib/sincronizacion-modulos.ts";
import { calcularMontosDocumento } from "../src/lib/montos-documento.ts";
import { calcularResumenFinanciero } from "../src/lib/finanzas.ts";
import { diasFacturablesRenta, horaRentaISO, mostrarHorarioRenta } from "../src/lib/horario-renta.ts";

test("un cambio refresca las vistas abiertas y marca las demás para recargarse sin perder borradores", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  let total = 5103;
  const observer = new QueryObserver(client, { queryKey: ["reportes-summary-v2", "2026-12"], queryFn: async () => total });
  const unsubscribe = observer.subscribe(() => {});
  await observer.refetch();
  for (const key of ["customers", "vehiculos-contrato", "calendario-v2", "pagos-renta", "documentos-renta", "disponibilidad-renta", "historial", "nota-debito", "profile"]) {
    client.setQueryData([key, "id"], { valor: "original" });
  }
  total = 8603;
  await invalidarModulos(client);
  assert.equal(observer.getCurrentResult().data, 8603);
  for (const key of ["customers", "vehiculos-contrato", "calendario-v2", "pagos-renta", "documentos-renta", "disponibilidad-renta", "historial"]) {
    assert.equal(client.getQueryState([key, "id"])?.isInvalidated, true, key);
  }
  assert.equal(client.getQueryState(["nota-debito", "id"])?.isInvalidated, false);
  assert.equal(client.getQueryState(["profile", "id"])?.isInvalidated, false);
  unsubscribe(); client.clear();
});

test("contrato, factura y confirmación calculan el total completo de las fotos", () => {
  for (const moneda of ["NIO", "USD"] as const) {
    for (const tipo of ["contrato", "factura", "confirmacion"]) {
      const montos = calcularMontosDocumento({ moneda, dias: 2, precio: 2551.5, hasOtrosServicios: true, viajeDias: 1, viajePrecio: 3500 }, tipo);
      assert.equal(montos.total, 8603);
      assert.equal(montos.moneda, moneda);
    }
  }
});

test("el depósito se mantiene separado del ingreso; descuentos e impuestos se incluyen una sola vez", () => {
  const resultado = calcularMontosDocumento({ moneda: "NIO", dias: 2, precio: 1000, deposito: 500, descuento: 100, impuesto: 200,
    extrasAdicionales: 50, hasOtrosServicios: true, viajeDias: 1, viajePrecio: 3500 }, "contrato");
  assert.equal(resultado.totalRenta, 5650);
  assert.equal(resultado.total, 6150);
  assert.equal(resultado.deposito, 500);
});

test("pagos mixtos mantienen el mismo saldo en la moneda de la renta", () => {
  const pagos = [
    { monto: 100, moneda: "USD" as const, deleted_at: null, estado: "pagado" },
    { monto: 3600, moneda: "NIO" as const, deleted_at: null, estado: "pagado" },
    { monto: 1000, moneda: "USD" as const, deleted_at: "2026-12-01", estado: "pagado" },
    { monto: 1000, moneda: "USD" as const, deleted_at: null, estado: "pendiente" },
  ];
  assert.equal(calcularResumenFinanciero(pagos, 8603, 0, "NIO", 36).saldoPendiente, 1403);
  assert.equal(calcularResumenFinanciero(pagos, 200, 50, "USD", 36).saldoPendiente, 50);
});

test("la renta del mismo día y la devolución a las 18:00 se muestran en Nicaragua", () => {
  const inicio = horaRentaISO("2026-12-11", "08:00")!;
  const fin = horaRentaISO("2026-12-11", "18:00")!;
  assert.equal(diasFacturablesRenta(inicio, fin), 1);
  assert.equal(diasFacturablesRenta(fin, inicio), 0);
  assert.match(mostrarHorarioRenta(fin, true), /11.*18:00/);
  assert.match(mostrarHorarioRenta("2026-12-11T00:00:00Z", false), /11/);
});
