import test from "node:test";
import assert from "node:assert/strict";
import { cumpleanosEnAnio, fechaNacimientoValida, mostrarFechaNacimiento, proximoCumpleanos, resumenCumpleanosMes } from "../src/lib/cumpleanos.ts";

test("el nacimiento es opcional y rechaza fechas inválidas o futuras", () => {
  for (const valor of [undefined, null, "", "1990-07-15", "2000-02-29", "2026-12-31"]) {
    assert.equal(fechaNacimientoValida(valor, "2026-12-31"), true, String(valor));
  }
  for (const valor of ["2027-01-01", "1990-02-29", "2000-02-30", "2026-13-01", "0000-01-01", "15/07/1990", " ", 1990]) {
    assert.equal(fechaNacimientoValida(valor, "2026-12-31"), false, String(valor));
  }
});

test("los cumpleaños se repiten cada año sin saltar el que es hoy", () => {
  assert.equal(proximoCumpleanos("1990-12-31", "2026-12-31"), "2026-12-31");
  assert.equal(proximoCumpleanos("1990-01-05", "2026-12-31"), "2027-01-05");
  assert.equal(proximoCumpleanos("1990-07-15", "2026-07-16"), "2027-07-15");
});

test("el 29 de febrero se celebra el 28 en años no bisiestos", () => {
  assert.equal(cumpleanosEnAnio("2000-02-29", 2027), "2027-02-28");
  assert.equal(cumpleanosEnAnio("2000-02-29", 2028), "2028-02-29");
  assert.equal(cumpleanosEnAnio("2000-02-29", 2100), "2100-02-28");
  assert.equal(proximoCumpleanos("2000-02-29", "2027-03-01"), "2028-02-29");
});

test("la ficha muestra el día guardado sin desplazarlo por zona horaria", () => {
  assert.match(mostrarFechaNacimiento("1990-01-01"), /01.*enero.*1990/);
  assert.equal(mostrarFechaNacimiento(null), "Sin registrar");
});

test("el resumen mensual informa al equipo e incluye todas las personas por fecha", () => {
  const clientes = [
    { id: "2", nombre: "Ana López", fecha_nacimiento: "1990-01-25", fecha_cumpleanos: "2027-01-25", telefono: null, whatsapp: null },
    { id: "1", nombre: "Luis Pérez", fecha_nacimiento: "1980-01-03", fecha_cumpleanos: "2027-01-03", telefono: null, whatsapp: null },
  ];
  const resumen = resumenCumpleanosMes(clientes, "2027-01");
  assert.match(resumen, /enero de 2027.*TM RENT A CAR/);
  assert.match(resumen, /Luis Pérez: 3 de enero/);
  assert.match(resumen, /Ana López: 25 de enero/);
  assert.ok(resumen.indexOf("Luis Pérez") < resumen.indexOf("Ana López"));
  assert.match(resumen, /Aviso interno para el equipo/);
  assert.match(resumenCumpleanosMes([], "2027-01"), /No hay clientes/);
});
