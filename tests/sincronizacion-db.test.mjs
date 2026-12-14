import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

import { calcularMontosDocumento } from '../src/lib/montos-documento.ts';
import { desglosarCobros } from '../src/lib/contabilidad-rentas.ts';

let db, cliente, vehiculo, renta, contrato, factura;
const row = async (sql, args = []) => (await db.query(sql, args)).rows[0];
before(async () => {
  db = new PGlite();
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE anon;
    CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid', true),'')::uuid $$;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects (id uuid DEFAULT gen_random_uuid(), bucket_id text, name text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;`);
  for (const file of [
    '20260627235318_f2e8faa1-fc72-46bf-a09c-6e020c9a0f2e.sql',
    '20260601000001_make_contratos_renta_id_nullable.sql', '20260602000001_add_form_data_to_contratos.sql',
    '20260726000002_add_tipo_cambio_to_config.sql', '20260728000001_estado_financiero_documentos.sql',
    '20260729000002_create_notas_debito.sql', '20260729000005_add_missing_deleted_at.sql',
    '20261127000001_cedula_fotos_pagos_conceptos.sql',
    '20261212000001_vehiculos_placa_unica.sql', '20261212000002_horarios_rentas.sql',
    '20261212000003_sincronizar_rentas_documentos.sql',
  ]) await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
  const staff = await row("INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES(gen_random_uuid(),'prueba@example.test','{}') RETURNING id");
  await db.query("SELECT set_config('test.uid',$1,false)", [staff.id]);
  await db.exec('GRANT USAGE ON SCHEMA auth TO authenticated; SET ROLE authenticated;');
  cliente = (await row("INSERT INTO clientes(nombre,documento) VALUES('Cliente de prueba','TEST') RETURNING id")).id;
  vehiculo = (await row("INSERT INTO vehiculos(codigo,placa,marca,modelo,anio) VALUES('Hilux','M TEST 1','Toyota','Hilux',2026) RETURNING id")).id;
  renta = (await row(`INSERT INTO rentas(cliente_id,vehiculo_id,fecha_inicio,fecha_devolucion,horario_confirmado,dias,tarifa,moneda)
    VALUES($1,$2,'2026-12-11T08:00-06','2026-12-13T08:00-06',true,2,2551.5,'NIO') RETURNING id`,[cliente,vehiculo])).id;
});
after(async () => { await db?.close(); });
afterEach(async () => {
  if (!renta) return;
  const r = await row('SELECT * FROM rentas WHERE id=$1',[renta]);
  const docs = (await db.query("SELECT tipo,form_data FROM contratos WHERE renta_id=$1 AND estado='emitido' AND coalesce(form_data->>'facturaModo','renta') <> 'conceptos'",[renta])).rows;
  for (const d of docs) {
    const calculado = calcularMontosDocumento(d.form_data,d.tipo);
    assert.equal(calculado.totalRenta, Number(r.total), 'PDF y renta deben coincidir');
    assert.equal(calculado.total, Number(r.total)+Number(r.deposito), 'la garantía se suma solo una vez');
    assert.equal(calculado.moneda, r.moneda);
  }
});

test('guardar el contrato propaga viaje, moneda y total a la renta', async () => {
  contrato = (await row("INSERT INTO contratos(renta_id,tipo,form_data) VALUES($1,'contrato',$2) RETURNING id",[renta,JSON.stringify({dias:2,precio:2551.5,moneda:'NIO',deposito:500,hasOtrosServicios:true,viajeDias:1,viajePrecio:3500})])).id;
  const r = await row('SELECT * FROM rentas WHERE id=$1',[renta]);
  assert.equal(Number(r.total),8603); assert.equal(Number(r.deposito),500); assert.equal(Number(r.extras),3500);
  assert.equal(r.servicios_documento.viajePrecio,3500);
  assert.equal((await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data.placa,'M TEST 1');
});

test('la factura comparte los importes; editar renta actualiza ambos PDF y horas del mismo día',async()=>{
  const f = (await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data;
  factura = (await row("INSERT INTO contratos(renta_id,tipo,form_data,pdf_url) VALUES($1,'factura',$2,'anterior.pdf') RETURNING id",[renta,JSON.stringify(f)])).id;
  await db.query("UPDATE contratos SET pdf_url='anterior.pdf' WHERE renta_id=$1",[renta]);
  await db.query("UPDATE rentas SET fecha_devolucion='2026-12-11T18:00-06',dias=1,tarifa=3000,descuento=100,impuesto=200 WHERE id=$1",[renta]);
  for (const id of [contrato,factura]) {
    const d = await row('SELECT form_data,pdf_url FROM contratos WHERE id=$1',[id]);
    assert.equal(d.pdf_url,null); assert.equal(d.form_data.hdev,'18:00'); assert.equal(d.form_data.fdev,'2026-12-11');
    assert.equal(d.form_data.precio,3000); assert.equal(d.form_data.viajePrecio,3500); assert.equal(d.form_data.descuento,100);
  }
  assert.equal(Number((await row('SELECT total FROM rentas WHERE id=$1',[renta])).total),6600);
});

test('editar factura también actualiza contrato y renta sin duplicar extras ni garantía',async()=>{
  await db.query(`UPDATE contratos SET form_data=form_data || '{"precio":4000,"moneda":"USD"}'::jsonb WHERE id=$1`,[factura]);
  assert.equal(Number((await row('SELECT total FROM rentas WHERE id=$1',[renta])).total),7600);
  const f = (await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data;
  assert.equal(f.moneda,'USD');assert.equal(f.precio,4000);assert.equal(f.deposito,500);
});

test('un horario inválido revierte documento y renta en la misma transacción',async()=>{
  await assert.rejects(db.query(`UPDATE contratos SET form_data=form_data || '{"hdev":"07:00","precio":1}'::jsonb WHERE id=$1`,[contrato]),/posterior|días y montos/);
  assert.equal(Number((await row('SELECT tarifa FROM rentas WHERE id=$1',[renta])).tarifa),4000);
  assert.equal((await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data.precio,4000);
});

test('pagos mixtos y cambio de importe recalculan el estado financiero',async()=>{
  await db.exec('UPDATE configuracion_empresa SET tipo_cambio=36');
  await db.query("INSERT INTO pagos(renta_id,monto,moneda) VALUES($1,100,'USD'),($1,3600,'NIO')",[renta]);
  assert.equal((await row('SELECT estado_financiero FROM rentas WHERE id=$1',[renta])).estado_financiero,'pago_parcial');
  await db.query("UPDATE rentas SET tarifa=100,extras=0,impuesto=0,descuento=0,deposito=100,servicios_documento='{}' WHERE id=$1",[renta]);
  assert.equal((await row('SELECT estado_financiero FROM rentas WHERE id=$1',[renta])).estado_financiero,'pagada');
  await db.query('UPDATE rentas SET tarifa=300 WHERE id=$1',[renta]);
  assert.equal((await row('SELECT estado_financiero FROM rentas WHERE id=$1',[renta])).estado_financiero,'pago_parcial');
});

test('mismo modelo y código se aceptan, la placa repetida normalizada se rechaza',async()=>{
  await db.exec("INSERT INTO vehiculos(codigo,placa,marca,modelo,anio) VALUES('Hilux','M TEST 2','Toyota','Hilux',2026)");
  await assert.rejects(db.exec("INSERT INTO vehiculos(codigo,placa,marca,modelo,anio) VALUES('Hilux','mtest1','Toyota','Hilux',2026)"),/unique/);
});

test('una reserva contigua se permite y un solapamiento se revierte desde documentos',async()=>{
  await db.query(`INSERT INTO rentas(cliente_id,vehiculo_id,fecha_inicio,fecha_devolucion,horario_confirmado,dias,tarifa)
    VALUES($1,$2,'2026-12-11T18:00-06','2026-12-11T20:00-06',true,1,100)`,[cliente,vehiculo]);
  await assert.rejects(db.query(`UPDATE contratos SET form_data=form_data || '{"hdev":"19:00"}'::jsonb WHERE id=$1`,[contrato]),/horario/);
  assert.equal((await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data.hdev,'18:00');
});

test('documentos anulados y facturas por conceptos conservan su contenido',async()=>{
  const anulado = (await row("INSERT INTO contratos(renta_id,tipo,estado,form_data) VALUES($1,'contrato','anulado','{\"precio\":999}') RETURNING id",[renta])).id;
  const concepto = (await row("INSERT INTO contratos(renta_id,tipo,form_data) VALUES($1,'factura','{\"facturaModo\":\"conceptos\",\"precio\":999}') RETURNING id",[renta])).id;
  await db.query('UPDATE rentas SET tarifa=350 WHERE id=$1',[renta]);
  for(const id of [anulado,concepto]) assert.equal((await row('SELECT form_data FROM contratos WHERE id=$1',[id])).form_data.precio,999);
});

test('quitar servicios no deja cargos viejos en ningún documento',async()=>{
  await db.query(`UPDATE rentas SET extras=0, servicios_documento='{}' WHERE id=$1`,[renta]);
  for (const id of [contrato,factura]) {
    const f = (await row('SELECT form_data FROM contratos WHERE id=$1',[id])).form_data;
    assert.equal(f.hasOtrosServicios,false); assert.equal(f.viajePrecio,0); assert.equal(f.extrasAdicionales,0);
  }
});

test('corregir cliente y placa se refleja en documentos sin cambiar importes',async()=>{
  const antes = Number((await row('SELECT total FROM rentas WHERE id=$1',[renta])).total);
  await db.query("UPDATE clientes SET nombre='Nombre corregido' WHERE id=$1",[cliente]);
  await db.query("UPDATE vehiculos SET placa='M NUEVA 1' WHERE id=$1",[vehiculo]);
  const f = (await row('SELECT form_data FROM contratos WHERE id=$1',[contrato])).form_data;
  assert.equal(f.cliente,'Nombre corregido');assert.equal(f.placa,'M NUEVA 1');
  assert.equal(Number((await row('SELECT total FROM rentas WHERE id=$1',[renta])).total),antes);
});

test('cerrar una renta conserva la otra reserva en la flota',async()=>{
  await db.query("UPDATE rentas SET estado='finalizada' WHERE id=$1",[renta]);
  assert.equal((await row('SELECT estado FROM vehiculos WHERE id=$1',[vehiculo])).estado,'reservado');
  await db.query("UPDATE rentas SET deleted_at=now() WHERE vehiculo_id=$1 AND estado='reservada'",[vehiculo]);
  assert.equal((await row('SELECT estado FROM vehiculos WHERE id=$1',[vehiculo])).estado,'disponible');
});


test('reportes contabilizan servicios como ingreso y separan la garantía del mismo cobro', async () => {
  const r = await row('SELECT * FROM rentas WHERE id=$1',[renta]);
  const cobros = desglosarCobros([{ id:'p',renta_id:renta,monto:Number(r.total)+Number(r.deposito),moneda:r.moneda,fecha:'2026-12-11',estado:'pagado'}],[r],36);
  assert.equal(cobros[0].ingreso, Number(r.total));
  assert.equal(cobros[0].garantia, Number(r.deposito));
});
