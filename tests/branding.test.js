import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { JsonStorage } from '../backend/src/storage/json-storage.js';
import { hashPassword } from '../backend/src/security.js';

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('identidad conserva estilos, paletas y requisitos de Control total', { timeout: 15000 }, async t => {
  const dir = await mkdtemp(path.join(process.cwd(), '.test-branding-'));
  const dataDir = path.join(dir, 'data');
  const backupDir = path.join(dir, 'backups');
  const port = await freePort();
  const secret = 'secreto-de-prueba-de-personalizacion-de-32-caracteres';
  const storage = new JsonStorage(dataDir);
  await storage.init();
  await storage.write('usuarios', [{
    id: 'u-admin',
    email: 'admin@branding.test',
    nombre: 'Dirección',
    rol: 'direccion',
    activo: true,
    passwordHash: await hashPassword('clave-segura-admin')
  }]);

  const child = spawn(process.execPath, ['backend/src/server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', SESSION_SECRET: secret, DATA_DIR: dataDir, BACKUP_DIR: backupDir },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverOutput = '';
  child.stderr.on('data', chunk => serverOutput += chunk.toString());
  child.stdout.on('data', chunk => serverOutput += chunk.toString());
  t.after(async () => {
    child.kill();
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(resolve, 2000).unref();
    });
    await rm(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let health;
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      health = await fetch(`${base}/api/health`);
      if (health.ok) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(health?.status, 200, `el servidor debe iniciar: ${serverOutput}`);

  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@branding.test', password: 'clave-segura-admin' })
  });
  assert.equal(login.status, 200);
  const token = (await login.json()).token;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const logoInstitucion = 'data:image/png;base64,AA==';
  const saveIdentity = payload => fetch(`${base}/api/identidad`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ nombreInstitucion: 'Escuela de prueba', numeroInstitucion: '01', logoInstitucion, ...payload })
  });

  const defaultStyle = await saveIdentity({
    estiloVisual: 'predeterminado',
    coloresInstitucionales: ['#176b58', '#dcefe5']
  });
  assert.equal(defaultStyle.status, 200);

  const basicStyle = await saveIdentity({
    estiloVisual: 'basico',
    coloresInstitucionales: ['#3155cc', '#f3bd38', '#30a88b']
  });
  assert.equal(basicStyle.status, 200);
  const basicIdentity = await (await fetch(`${base}/api/identidad`)).json();
  assert.equal(basicIdentity.estiloVisual, 'basico');
  assert.deepEqual(basicIdentity.coloresInstitucionales, ['#3155cc', '#f3bd38', '#30a88b']);

  const incompleteControl = await saveIdentity({
    estiloVisual: 'control_total',
    coloresInstitucionales: ['#176b58', '#dcefe5']
  });
  assert.equal(incompleteControl.status, 400);

  const controlPayload = {
    estiloVisual: 'control_total',
    coloresInstitucionales: ['#176b58', '#dcefe5'],
    formaComponentes: 'angular',
    tamanoFuente: 'grande',
    coloresControlTotal: ['#334cff', '#12b8a6', '#10182a', '#ffb52e'],
    opcionesPorRol: {
      alumno: ['perfil', 'asistencias'],
      tutor: ['perfil', 'justificaciones'],
      maestro: ['perfil', 'listas_asistencia']
    }
  };
  const controlStyle = await saveIdentity(controlPayload);
  assert.equal(controlStyle.status, 200);
  const controlIdentity = await (await fetch(`${base}/api/identidad`)).json();
  assert.equal(controlIdentity.estiloVisual, 'control_total');
  assert.equal(controlIdentity.formaComponentes, 'angular');
  assert.equal(controlIdentity.tamanoFuente, 'grande');
  assert.deepEqual(controlIdentity.coloresControlTotal, controlPayload.coloresControlTotal);
  assert.deepEqual(controlIdentity.opcionesPorRol, controlPayload.opcionesPorRol);

  const invalidRoleOption = await saveIdentity({
    ...controlPayload,
    opcionesPorRol: { ...controlPayload.opcionesPorRol, alumno: ['usuarios'] }
  });
  assert.equal(invalidRoleOption.status, 400);
});
