export const BANCOS_PAGO = ["BAC", "BDF", "LAFISE", "BANPRO", "AVANZ", "BILLETERA MOVIL"] as const;
export type BancoPago = typeof BANCOS_PAGO[number];

/** Las referencias anteriores conservan su texto y sus ceros iniciales. */
export function desglosarReferenciaPago(valor: string | null | undefined): { banco: BancoPago | ""; numero: string } {
  const referencia = valor ?? "";
  for (const banco of BANCOS_PAGO) {
    const prefijo = `${banco} · `;
    if (referencia === banco || referencia === prefijo.trimEnd()) return { banco, numero: "" };
    if (referencia.startsWith(prefijo)) return { banco, numero: referencia.slice(prefijo.length) };
  }
  return { banco: "", numero: referencia };
}

export function unirReferenciaPago(banco: BancoPago | "", numero: string): string {
  return banco ? (numero ? `${banco} · ${numero}` : banco) : numero;
}

export function referenciaPagoParaGuardar(valor: string | null | undefined): string | null {
  const { banco, numero } = desglosarReferenciaPago(valor);
  return unirReferenciaPago(banco, numero.trim()) || null;
}
