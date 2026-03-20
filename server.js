'use strict';

/**
 * server.js — GFlowRC Service
 * Servidor HTTP local para el proceso de Remito Electrónico Cárnico
 *
 * Endpoints:
 *   GET  /health                     — Verifica que el servicio está corriendo
 *   POST /remito/generar             — Genera un remito (con anti-duplicación)
 *   GET  /remito/ultimo              — Último remito emitido en ARCA
 *   GET  /remito/consultar/:cod      — Consulta un remito por codRemito
 *   POST /destinos                   — Destinos habilitados para un CUIT cliente
 */

const express  = require('express');
const { loadConfig } = require('./lib/config');
const logger   = require('./lib/logger');
const service  = require('./lib/wsre-service');
const fs       = require('fs');
const path     = require('path');

// ─── Inicialización ───────────────────────────────────────────────────────────

let config;
try {
  config = loadConfig();
} catch (e) {
  console.error('ERROR CRÍTICO al cargar configuración:', e.message);
  process.exit(1);
}

logger.init(config.logPath);
logger.info('GFlowRC Service iniciando...', {
  cuit:      config.cuit,
  ambiente:  config.ambiente,
  puerto:    config.puerto,
});

// Crear carpeta de logs si no existe
if (!fs.existsSync(config.logPath)) {
  fs.mkdirSync(config.logPath, { recursive: true });
}

// ─── Express ──────────────────────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: '1mb' }));

// ─── Middleware de logging ────────────────────────────────────────────────────

app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`, req.body && Object.keys(req.body).length ? { body: req.body } : undefined);
  next();
});

// ─── GET /health ──────────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.json({
    ok:        true,
    servicio:  'GFlowRC',
    version:   '1.0.0',
    ambiente:  config.ambiente,
    cuit:      config.cuit,
    timestamp: new Date().toISOString(),
  });
});

// ─── POST /remito/generar ─────────────────────────────────────────────────────

/**
 * Body esperado:
 * {
 *   idReq:             number,
 *   tipoMovimiento:    string,   'ENV' | 'PLA'
 *   categoriaEmisor:   number,
 *   tipoReceptor:      string,
 *   categoriaReceptor: number,
 *   cuitReceptor:      string,
 *   codDomDestino:     string,
 *   cuitTransportista: string,
 *   cuitConductor:     string,
 *   fechaInicioViaje:  string,   'YYYY-MM-DD'
 *   distanciaKm:       number,
 *   dominio:           string,
 *   mercaderias: [{
 *     codTipoProd: string,
 *     tropa:       number,
 *     kilos:       number,
 *     unidades:    number,
 *   }]
 * }
 */
app.post('/remito/generar', async (req, res) => {
  const remito = req.body;

  // Validación mínima del body
  if (!remito || typeof remito.idReq === 'undefined') {
    return res.status(400).json({
      ok: false,
      mensajeError: 'Body inválido: falta idReq',
    });
  }

  try {
    const resultado = await service.emitirRemito(config, remito);
    const httpStatus = resultado.ok ? 200 : 422;
    return res.status(httpStatus).json(resultado);
  } catch (e) {
    logger.error('Error en /remito/generar', { error: e.message, stack: e.stack });
    return res.status(500).json({
      ok:           false,
      mensajeError: e.message,
    });
  }
});

// ─── GET /remito/ultimo ───────────────────────────────────────────────────────

app.get('/remito/ultimo', async (req, res) => {
  try {
    const ultimo = await service.obtenerUltimoRemito(config);
    if (!ultimo) {
      return res.json({ ok: true, encontrado: false, remito: null });
    }
    return res.json({ ok: true, encontrado: true, remito: ultimo });
  } catch (e) {
    logger.error('Error en /remito/ultimo', { error: e.message });
    return res.status(500).json({ ok: false, mensajeError: e.message });
  }
});

// ─── GET /remito/consultar/:cod ───────────────────────────────────────────────

app.get('/remito/consultar/:cod', async (req, res) => {
  const codRemito = req.params.cod;
  if (!codRemito) {
    return res.status(400).json({ ok: false, mensajeError: 'Falta el parámetro codRemito' });
  }

  try {
    const remito = await service.consultarRemitoPorCodigo(config, codRemito);
    if (!remito) {
      return res.json({ ok: true, encontrado: false, remito: null });
    }
    return res.json({ ok: true, encontrado: true, remito });
  } catch (e) {
    logger.error('Error en /remito/consultar', { error: e.message, codRemito });
    return res.status(500).json({ ok: false, mensajeError: e.message });
  }
});

// ─── POST /destinos ───────────────────────────────────────────────────────────

/**
 * Body: { cuitCliente: "20123456789" }
 */
app.post('/destinos', async (req, res) => {
  const { cuitCliente } = req.body || {};
  if (!cuitCliente) {
    return res.status(400).json({ ok: false, mensajeError: 'Falta cuitCliente' });
  }

  try {
    const destinos = await service.obtenerDestinosCliente(config, cuitCliente);
    return res.json({ ok: true, destinos });
  } catch (e) {
    logger.error('Error en /destinos', { error: e.message, cuitCliente });
    return res.status(500).json({ ok: false, mensajeError: e.message });
  }
});

// ─── Manejador de errores globales ────────────────────────────────────────────

app.use((err, req, res, next) => {
  logger.error('Error no manejado', { error: err.message });
  res.status(500).json({ ok: false, mensajeError: 'Error interno del servidor' });
});

// ─── Inicio del servidor ──────────────────────────────────────────────────────

const puerto = config.puerto;
app.listen(puerto, '127.0.0.1', () => {
  logger.info(`GFlowRC Service escuchando en http://127.0.0.1:${puerto}`);
  logger.info(`Ambiente: ${config.ambiente} | CUIT: ${config.cuit}`);
});

// Capturar errores no manejados para no cortar el servicio
process.on('uncaughtException', (e) => {
  logger.error('uncaughtException', { error: e.message, stack: e.stack });
});
process.on('unhandledRejection', (reason) => {
  logger.error('unhandledRejection', { reason: String(reason) });
});
