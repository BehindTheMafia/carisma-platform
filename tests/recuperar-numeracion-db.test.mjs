import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

let db;
const row = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const estado = async (numero, liberar = false) =>
  (await row('SELECT gestionar_numero_documento($1,$2) AS estado', [numero, liberar])).estado;

before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE authenticated;
    CREATE ROLE anon;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('test.uid', true),'')::uuid
    $$;
    CREATE FUNCTION public.is_staff(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT $1 = '00000000-0000-0000-0000-000000000001'::uuid
    $$;
    CREATE TABLE rentas (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), numero_oficial text, deleted_at timestamptz, created_at timestamptz DEFAULT now());
    CREATE TABLE contratos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), renta_id uuid, tipo text, numero text, form_data jsonb, created_at timestamptz DEFAULT now(), deleted_at timestamptz);
    CREATE TABLE pagos (renta_id uuid, contrato_id uuid, deleted_at timestamptz);
    CREATE TABLE notas_debito (renta_id uuid, deleted_at timestamptz);
    CREATE TABLE egresos (renta_id uuid, deleted_at timestamptz);
    SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
  `);
  for (const file of [
    '20261123000001_reservar_numeros_documentos.sql',
    '20261222163559_recuperar_numeros_documentos.sql',
  ]) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
  }
});

after(async () => { await db?.close(); });

test('recupera una reserva huérfana y el número de una renta eliminada', async () => {
  const renta = await row("INSERT INTO rentas(numero_oficial,deleted_at) VALUES('0071',now()) RETURNING id");
  await db.exec("DELETE FROM numeros_documento_usados WHERE clave='71'; INSERT INTO numeros_documento_usados(clave,documento_id) VALUES('71',gen_random_uuid())");
  assert.equal(await estado('0071'), 'recuperable');
  assert.equal(await estado('0071', null), 'recuperable');
  assert.equal(await estado('71', true), 'liberado');
  assert.equal((await row('SELECT numero_oficial FROM rentas WHERE id=$1', [renta.id])).numero_oficial, null);
  assert.equal(await estado('00071'), 'disponible');
  await db.exec(`INSERT INTO contratos(tipo,form_data) VALUES('contrato','{"docNum":"0071"}')`);
  assert.equal(await estado('71', true), 'ocupado');
  await assert.rejects(db.exec(`INSERT INTO contratos(tipo,form_data) VALUES('factura','{"facturaModo":"conceptos","facturaNum":"71"}')`), /ya está utilizado/);
});

test('una reserva de documento eliminado no se puede usar sin liberación explícita', async () => {
  await db.exec(`INSERT INTO contratos(tipo,form_data) VALUES('contrato','{"docNum":"0072"}'); DELETE FROM contratos WHERE form_data->>'docNum'='0072'`);
  await assert.rejects(db.exec("INSERT INTO rentas(numero_oficial) VALUES('72')"), /ya está utilizado/);
  assert.equal(await estado('0072', true), 'liberado');
  await db.exec("INSERT INTO rentas(numero_oficial) VALUES('72')");
  assert.equal(await estado('0072'), 'ocupado');
});

test('conserva números con pagos, gastos y documentos históricos', async () => {
  const renta = await row("INSERT INTO rentas(numero_oficial,deleted_at) VALUES('0080',now()) RETURNING id");
  await db.query('INSERT INTO pagos(renta_id,deleted_at) VALUES($1,now())', [renta.id]);
  assert.equal(await estado('80', true), 'vinculado');
  await db.query('DELETE FROM pagos WHERE renta_id=$1', [renta.id]);
  await db.query('INSERT INTO egresos(renta_id) VALUES($1)', [renta.id]);
  assert.equal(await estado('80', true), 'vinculado');
  await db.query('DELETE FROM egresos WHERE renta_id=$1', [renta.id]);
  await db.query('INSERT INTO contratos(renta_id,tipo,deleted_at) VALUES($1,\'contrato\',now())', [renta.id]);
  assert.equal(await estado('80', true), 'ocupado');
  assert.equal((await row('SELECT numero_oficial FROM rentas WHERE id=$1', [renta.id])).numero_oficial, '0080');
});

test('eliminar una renta sin documentos libera su número automáticamente', async () => {
  const renta = await row("INSERT INTO rentas(numero_oficial) VALUES('0081') RETURNING id");
  await db.query('UPDATE rentas SET deleted_at=now() WHERE id=$1', [renta.id]);
  assert.equal(await estado('81'), 'disponible');
  assert.equal((await row('SELECT numero_oficial FROM rentas WHERE id=$1', [renta.id])).numero_oficial, null);
  await db.exec("INSERT INTO rentas(numero_oficial) VALUES('81')");
  assert.equal(await estado('0081'), 'ocupado');
});

test('la reserva de un expediente que tuvo un documento emitido requiere confirmación', async () => {
  const renta = await row("INSERT INTO rentas(numero_oficial) VALUES('0082') RETURNING id");
  const doc = await row(`INSERT INTO contratos(renta_id,tipo,form_data) VALUES($1,'contrato','{"docNum":"0082"}') RETURNING id`, [renta.id]);
  await db.query('DELETE FROM contratos WHERE id=$1', [doc.id]);
  await db.query('UPDATE rentas SET deleted_at=now() WHERE id=$1', [renta.id]);
  assert.equal(await estado('0082'), 'recuperable');
  assert.equal(await estado('82', true), 'liberado');
});

test('una factura con numeración distinta protege el expediente si después se elimina', async () => {
  const renta = await row("INSERT INTO rentas(numero_oficial) VALUES('0083') RETURNING id");
  const doc = await row(`INSERT INTO contratos(renta_id,tipo,form_data) VALUES($1,'factura','{"facturaNum":"0084"}') RETURNING id`, [renta.id]);
  await db.query('DELETE FROM contratos WHERE id=$1', [doc.id]);
  await db.query('UPDATE rentas SET deleted_at=now() WHERE id=$1', [renta.id]);
  assert.equal(await estado('83'), 'recuperable');
});

test('solo el personal autorizado puede gestionar los números', async () => {
  await db.exec("SELECT set_config('test.uid','00000000-0000-0000-0000-000000000002',false)");
  await assert.rejects(estado('0071', true), /No tienes permiso/);
});
