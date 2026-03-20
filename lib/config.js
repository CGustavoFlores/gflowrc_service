'use strict';

const fs = require('fs');
const path = require('path');

// Path fijo del config — siempre en C:\_GflowRC\config.json
const CONFIG_PATH = 'C:\\_GflowRC\\config.json';

let _config = null;

/**
 * Carga y valida el archivo de configuración.
 * Lanza error con mensaje claro si falta algo crítico.
 */
function loadConfig() {
  if (_config) return _config;

  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error(
      `No se encontró el archivo de configuración en ${CONFIG_PATH}.\n` +
      `Copiá config.example.json como config.json y completá los valores.`
    );
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    throw new Error(`Error al leer ${CONFIG_PATH}: ${e.message}`);
  }

  // Validar campos obligatorios
  const required = ['cuit', 'pfxPath', 'ambiente', 'puntoEmision'];
  for (const field of required) {
    if (!raw[field]) {
      throw new Error(`Falta el campo obligatorio "${field}" en ${CONFIG_PATH}`);
    }
  }

  if (!['produccion', 'homologacion'].includes(raw.ambiente)) {
    throw new Error(`El campo "ambiente" debe ser "produccion" o "homologacion"`);
  }

  if (!fs.existsSync(raw.pfxPath)) {
    throw new Error(
      `No se encontró el certificado en ${raw.pfxPath}.\n` +
      `Verificá que el archivo .pfx esté en esa ruta.`
    );
  }

  _config = {
    cuit:             raw.cuit.toString().trim(),
    pfxPath:          raw.pfxPath,
    pfxPassword:      raw.pfxPassword,
    ambiente:         raw.ambiente,
    tipoComprobante:  raw.tipoComprobante || 995,
    puntoEmision:     raw.puntoEmision.toString().padStart(4, '0'),
    puerto:           raw.puerto || 3001,
    logPath:          raw.logPath || 'C:\\_GflowRC\\logs',
    tokenCachePath:   raw.tokenCachePath || 'C:\\_GflowRC\\wsaa-token.json',
    qrImagePath:      raw.qrImagePath || 'C:\\_GflowRC\\CODIGOQR.png',

    // URLs de ARCA según ambiente
    wsaaUrl: raw.ambiente === 'produccion'
      ? 'https://wsaa.afip.gov.ar/ws/services/LoginCms'
      : 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms',

    wsremcarneUrl: raw.ambiente === 'produccion'
      ? 'https://ws.afip.gov.ar/wsremcarne/services/RemCarneService'
      : 'https://wsremcarnehomo.afip.gov.ar/wsremcarne/services/RemCarneService',

    // Service ID del WSREMCARNE para el TRA
    wsremcarneServiceId: 'wsremcarne',
  };

  return _config;
}

/**
 * Recarga el config desde disco (útil si se editó en caliente).
 */
function reloadConfig() {
  _config = null;
  return loadConfig();
}

module.exports = { loadConfig, reloadConfig };
