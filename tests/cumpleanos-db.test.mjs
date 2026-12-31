import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { cumpleanosEnAnio } from "../src/lib/cumpleanos.ts";

let db;
const staff = "00000000-0000-0000-0000-000000000001";
const row = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const sync = async (hoy) => (await row("SELECT public.sync_recordatorios_cumpleanos($1::date) AS n", [hoy])).n;
const avisos = async (id) => (await db.query("SELECT * FROM recordatorios WHERE tipo='cumpleanos' AND cliente_id=$1 ORDER BY fecha_evento", [id])).rows;
const fechaISO = (fecha) => typeof fecha === "string" ? fecha.slice(0, 10) : fecha.toISOString().slice(0, 10);
const crear = async (nombre, nacimiento = null) => {
  const cliente = await row("INSERT INTO clientes(nombre,documento,fecha_nacimiento) VALUES($1,gen_random_uuid()::text,$2) RETURNING id", [nombre, nacimiento]);
  // Las pruebas con fechas fijas reinician lo que haya generado el trigger de hoy.
  await db.query("DELETE FROM recordatorios WHERE cliente_id=$1", [cliente.id]);
  return cliente.id;
};

before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
    CREATE FUNCTION public.is_staff(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT $1 = '${staff}'::uuid $$;
    CREATE TABLE clientes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), nombre text NOT NULL, documento text NOT NULL,
      telefono text, whatsapp text, deleted_at timestamptz);
    ALTER TABLE clientes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY clientes_staff ON clientes FOR ALL TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT SELECT, INSERT, UPDATE ON clientes TO authenticated;
    CREATE TABLE vehiculos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), marca text, modelo text, placa text);
    CREATE TABLE rentas (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cliente_id uuid, vehiculo_id uuid,
      estado text, fecha_devolucion timestamptz, deleted_at timestamptz);
    CREATE TABLE seguros (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vehiculo_id uuid, aseguradora text,
      numero_poliza text, fecha_vencimiento date, activo boolean, deleted_at timestamptz);
    SELECT set_config('test.uid','${staff}',false);
  `);
  for (const file of [
    "20260704000002_create_recordatorios.sql",
    "20260704000004_seguro_recordatorios.sql",
    "20261231000001_cumpleanos_tipo.sql",
    "20261231000002_clientes_cumpleanos.sql",
  ]) await db.exec(await readFile(new URL("../supabase/migrations/" + file, import.meta.url), "utf8"));
  await db.exec("GRANT SELECT, UPDATE ON recordatorios TO authenticated");
});

after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`RESET ROLE; SELECT set_config('test.uid','${staff}',false); TRUNCATE recordatorios, rentas, seguros, clientes, vehiculos CASCADE;`);
});

test("permite registrar y editar el nacimiento sin exigirlo a clientes existentes", async () => {
  const id = await crear("Cliente existente");
  assert.equal((await row("SELECT fecha_nacimiento FROM clientes WHERE id=$1", [id])).fecha_nacimiento, null);
  await db.query("UPDATE clientes SET fecha_nacimiento='1985-07-15' WHERE id=$1", [id]);
  assert.equal(fechaISO((await row("SELECT fecha_nacimiento FROM clientes WHERE id=$1", [id])).fecha_nacimiento), "1985-07-15");
  await assert.rejects(db.query("UPDATE clientes SET fecha_nacimiento=((CURRENT_TIMESTAMP AT TIME ZONE 'America/Managua')::date + 1) WHERE id=$1", [id]), /clientes_fecha_nacimiento_valida/);
  await assert.rejects(db.query("UPDATE clientes SET fecha_nacimiento='infinity' WHERE id=$1", [id]), /clientes_fecha_nacimiento_valida/);
});

test("crea el aviso siete días antes y no ocho; no lo duplica aunque ya esté revisado", async () => {
  const id = await crear("Ana García", "1990-06-15");
  assert.equal(await sync("2030-06-07"), 0);
  assert.equal(await sync("2030-06-08"), 1);
  const [aviso] = await avisos(id);
  assert.equal(fechaISO(aviso.fecha_programada), "2030-06-08");
  assert.equal(fechaISO(aviso.fecha_evento), "2030-06-15");
  assert.match(aviso.mensaje, /Ana García.*15\/06\/2030/);
  assert.match(aviso.mensaje, /Aviso interno para el equipo de TM RENT A CAR/);
  await db.query("UPDATE recordatorios SET enviado=true WHERE id=$1", [aviso.id]);
  assert.equal(await sync("2030-06-09"), 0);
  assert.equal((await avisos(id)).length, 1);
  assert.equal((await avisos(id))[0].enviado, true);
});

test("diciembre avisa los cumpleaños de enero y repite el aviso al año siguiente", async () => {
  const id = await crear("Luis Pérez", "1980-01-01");
  assert.equal(await sync("2030-12-25"), 1);
  assert.equal(fechaISO((await avisos(id))[0].fecha_evento), "2031-01-01");
  assert.equal(await sync("2031-12-25"), 1);
  assert.equal((await avisos(id)).length, 2);
});

test("recupera un aviso registrado a menos de siete días sin mover su fecha programada", async () => {
  const id = await crear("Cliente registrado tarde", "1990-06-15");
  assert.equal(await sync("2030-06-12"), 1);
  assert.equal(fechaISO((await avisos(id))[0].fecha_programada), "2030-06-08");
  assert.equal(await sync("2030-06-15"), 0);
});

test("el 29 de febrero usa la misma regla en la base de datos y en la ficha", async () => {
  const id = await crear("Cliente bisiesto", "2000-02-29");
  for (const [anio, hoy] of [[2031, "2031-02-21"], [2032, "2032-02-22"], [2100, "2100-02-21"]]) {
    assert.equal(await sync(hoy), 1);
    const fecha = fechaISO((await row("SELECT cumpleanos_en_anio('2000-02-29',$1) AS fecha", [anio])).fecha);
    assert.equal(fecha, cumpleanosEnAnio("2000-02-29", anio));
    assert.ok((await avisos(id)).some((aviso) => fechaISO(aviso.fecha_evento) === fecha));
  }
});

test("el mes completo incluye días pasados y futuros y excluye eliminados o sin fecha", async () => {
  await crear("Final del mes", "1980-06-30");
  await crear("Principio del mes", "1990-06-01");
  await crear("Otro mes", "1990-07-01");
  await crear("Sin nacimiento");
  const eliminado = await crear("Cliente eliminado", "1990-06-12");
  await db.query("UPDATE clientes SET deleted_at=now() WHERE id=$1", [eliminado]);
  const mes = (await db.query("SELECT * FROM clientes_cumpleanos_mes('2030-06-15')")).rows;
  assert.deepEqual(mes.map((cliente) => cliente.nombre), ["Principio del mes", "Final del mes"]);
  assert.deepEqual(mes.map((cliente) => fechaISO(cliente.fecha_cumpleanos)), ["2030-06-01", "2030-06-30"]);
});

test("guardar el cliente genera el aviso y las correcciones actualizan el mensaje sin reabrirlo", async () => {
  const { hoy, cumple } = await row("SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'America/Managua')::date AS hoy, ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Managua')::date+7) AS cumple");
  const nacimiento = "2000-" + fechaISO(cumple).slice(5);
  const { id } = await row("INSERT INTO clientes(nombre,documento,fecha_nacimiento,telefono) VALUES('Ana García','TEST',$1,'50512345678') RETURNING id", [nacimiento]);
  const [original] = await avisos(id);
  assert.ok(original);
  assert.equal(fechaISO(original.fecha_programada), fechaISO(hoy));
  await db.query("UPDATE recordatorios SET enviado=true WHERE id=$1", [original.id]);
  await db.query("UPDATE clientes SET nombre='Ana López', telefono='50587654321' WHERE id=$1", [id]);
  const [corregido] = await avisos(id);
  assert.equal(corregido.id, original.id);
  assert.equal(corregido.enviado, true);
  assert.match(corregido.mensaje, /Ana López/);
  assert.match(corregido.mensaje, /50587654321/);
});

test("corregir, quitar el nacimiento o eliminar al cliente cancela avisos obsoletos", async () => {
  const id = await crear("Cliente corregido", "1990-06-15");
  await sync("2030-06-08");
  await db.query("UPDATE clientes SET fecha_nacimiento='1990-07-15' WHERE id=$1", [id]);
  assert.equal((await avisos(id)).length, 0);
  await sync("2030-07-08");
  await db.query("UPDATE clientes SET fecha_nacimiento=null WHERE id=$1", [id]);
  assert.equal((await avisos(id)).length, 0);
  await db.query("UPDATE clientes SET fecha_nacimiento='1990-07-15' WHERE id=$1", [id]);
  await sync("2030-07-08");
  await db.query("UPDATE clientes SET deleted_at=now() WHERE id=$1", [id]);
  assert.equal((await avisos(id)).length, 0);
});

test("dos clientes con el mismo cumpleaños tienen avisos independientes", async () => {
  const a = await crear("Ana", "1990-06-15");
  const b = await crear("Luis", "1980-06-15");
  assert.equal(await sync("2030-06-08"), 2);
  assert.equal((await avisos(a)).length, 1);
  assert.equal((await avisos(b)).length, 1);
});

test("la sincronización diaria conserva los recordatorios de devoluciones y seguros", async () => {
  const cliente = await crear("Cliente de renta");
  const vehiculo = await row("INSERT INTO vehiculos(marca,modelo,placa) VALUES('Toyota','Hilux','LOCAL') RETURNING id");
  await db.query("INSERT INTO rentas(cliente_id,vehiculo_id,estado,fecha_devolucion) VALUES($1,$2,'activa',CURRENT_DATE+1)", [cliente, vehiculo.id]);
  await db.query("INSERT INTO seguros(vehiculo_id,aseguradora,numero_poliza,fecha_vencimiento,activo) VALUES($1,'Seguro','POLIZA',CURRENT_DATE+7,true)", [vehiculo.id]);
  assert.equal((await row("SELECT sync_recordatorios() AS n")).n, 2);
  assert.deepEqual((await db.query("SELECT tipo FROM recordatorios ORDER BY tipo")).rows.map((r) => r.tipo), ["devolucion", "vencimiento_seguro"]);
  assert.equal((await row("SELECT sync_recordatorios() AS n")).n, 0);
});

test("solo el personal autorizado consulta el mes o genera avisos", async () => {
  await crear("Cliente privado", "1990-06-15");
  await db.exec("SET ROLE authenticated");
  assert.equal((await db.query("SELECT * FROM clientes_cumpleanos_mes('2030-06-01')")).rows.length, 1);
  assert.equal(await sync("2030-06-08"), 1);
  await db.exec("SELECT set_config('test.uid','00000000-0000-0000-0000-000000000002',false)");
  assert.equal((await db.query("SELECT * FROM clientes_cumpleanos_mes('2030-06-01')")).rows.length, 0);
  await assert.rejects(sync("2030-06-08"), /personal autorizado/);
  await assert.rejects(db.query("SELECT sync_recordatorios()"), /personal autorizado/);
  await db.exec("RESET ROLE; SET ROLE anon");
  await assert.rejects(db.query("SELECT sync_recordatorios_cumpleanos()"), /permission denied/);
});
