import test from "node:test";
import assert from "node:assert/strict";
import { BANCOS_PAGO, desglosarReferenciaPago, referenciaPagoParaGuardar, unirReferenciaPago } from "../src/lib/referencia-pago.ts";

test("el banco y la referencia conservan todos los ceros iniciales al guardar y reabrir", () => {
  for (const banco of BANCOS_PAGO) {
    const valor = referenciaPagoParaGuardar(unirReferenciaPago(banco, "000046751459"));
    assert.equal(valor, `${banco} · 000046751459`);
    assert.deepEqual(desglosarReferenciaPago(valor), { banco, numero: "000046751459" });
  }
});

test("las referencias antiguas se editan sin asignarles un banco automáticamente", () => {
  for (const numero of ["000046751459", "Comprobante de caja #123", "OTRO BANCO - 00034", "BAC-00035"]) {
    assert.deepEqual(desglosarReferenciaPago(numero), { banco: "", numero });
    assert.equal(referenciaPagoParaGuardar(numero), numero);
  }
});

test("se puede añadir, cambiar o quitar el banco conservando el número", () => {
  const anterior = desglosarReferenciaPago("000046751459");
  const conBanco = desglosarReferenciaPago(unirReferenciaPago("BAC", anterior.numero));
  const otroBanco = referenciaPagoParaGuardar(unirReferenciaPago("BDF", conBanco.numero));
  assert.equal(otroBanco, "BDF · 000046751459");
  assert.equal(unirReferenciaPago("", desglosarReferenciaPago(otroBanco).numero), "000046751459");
});

test("un pago puede registrar solo el banco o dejar la referencia opcional vacía", () => {
  assert.equal(referenciaPagoParaGuardar(unirReferenciaPago("BILLETERA MOVIL", "")), "BILLETERA MOVIL");
  assert.deepEqual(desglosarReferenciaPago("BILLETERA MOVIL"), { banco: "BILLETERA MOVIL", numero: "" });
  for (const vacio of [null, undefined, "", "   "]) assert.equal(referenciaPagoParaGuardar(vacio), null);
});

test("limpia espacios de los extremos sin dejar separadores ni duplicar el banco", () => {
  const valor = referenciaPagoParaGuardar(unirReferenciaPago("BANPRO", "  0000123  "));
  assert.equal(valor, "BANPRO · 0000123");
  assert.equal(referenciaPagoParaGuardar(unirReferenciaPago("BANPRO", "   ")), "BANPRO");
  assert.equal(referenciaPagoParaGuardar(valor), valor);
  assert.equal(referenciaPagoParaGuardar("BANPRO ·"), "BANPRO");
});
