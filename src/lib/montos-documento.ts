import type { FormData } from "../components/contratos/ContratoForm.tsx";
import { redondear } from "./contabilidad-rentas.ts";
import { calcularTotalConceptos } from "./factura-conceptos.ts";
import { convertCurrency, type Moneda } from "./format.ts";

type DatosMontos = Partial<Pick<FormData,
  "moneda" | "monedaConceptos" | "facturaModo" | "conceptosFactura" | "vehiculos" |
  "descuento" | "impuesto" | "extrasAdicionales" | "dias" | "precio" | "deposito" | "hasOtrosServicios" | "tasa" |
  "choferDias" | "choferPrecio" | "viaticosDias" | "viaticosPrecio" |
  "hospedajeDias" | "hospedajePrecio" | "viajeDias" | "viajePrecio"
>>;

export const TASA_PREDETERMINADA_DOCUMENTO = 36.6243;

function numero(valor: unknown): number {
  const monto = Number(valor);
  return Number.isFinite(monto) ? monto : 0;
}

export function calcularMontosDocumento(data: DatosMontos, tipo: string) {
  const porConceptos = tipo === "factura" && data.facturaModo === "conceptos";
  const moneda: Moneda = (porConceptos ? data.monedaConceptos : data.moneda) === "NIO" ? "NIO" : "USD";
  const monedaEquivalente: Moneda = moneda === "NIO" ? "USD" : "NIO";
  const importe = (dias: unknown, tarifa: unknown) => redondear(numero(dias) * numero(tarifa));

  let subtotal: number;
  if (porConceptos) {
    subtotal = calcularTotalConceptos(data.conceptosFactura);
  } else if (tipo === "proforma") {
    subtotal = redondear((data.vehiculos ?? []).reduce((suma, v) => suma + importe(v.days, v.price), 0));
  } else {
    subtotal = importe(data.dias, data.precio);
  }

  const conExtras = !porConceptos && data.hasOtrosServicios;
  const chofer = conExtras ? importe(data.choferDias, data.choferPrecio) : 0;
  const viaticos = conExtras ? importe(data.viaticosDias, data.viaticosPrecio) : 0;
  const hospedaje = conExtras ? importe(data.hospedajeDias, data.hospedajePrecio) : 0;
  const viaje = conExtras ? importe(data.viajeDias, data.viajePrecio) : 0;
  const deposito = porConceptos ? 0 : redondear(numero(data.deposito));
  const descuento = porConceptos ? 0 : redondear(numero(data.descuento));
  const impuesto = porConceptos ? 0 : redondear(numero(data.impuesto));
  const extrasAdicionales = porConceptos ? 0 : redondear(numero(data.extrasAdicionales));
  const totalRenta = redondear(subtotal + chofer + viaticos + hospedaje + viaje + extrasAdicionales + impuesto - descuento);
  const total = redondear(totalRenta + deposito);
  const tasa = numero(data.tasa ?? TASA_PREDETERMINADA_DOCUMENTO);
  const equivalente = tasa > 0 ? redondear(convertCurrency(total, moneda, monedaEquivalente, tasa)) : null;

  return { descuento, impuesto, extrasAdicionales, totalRenta, moneda, monedaEquivalente, subtotal, chofer, viaticos, hospedaje, viaje, deposito, total, tasa, equivalente };
}
