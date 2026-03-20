'use strict';

/**
 * wsre-service.js — Orquestador del proceso de emisión de remito cárnico
 *
 * Lógica anti-duplicación:
 *   Antes de generar, consulta a ARCA cuál fue el último remito emitido.
 *   Si el idReq del último coincide con el que se quiere emitir,
 *   devuelve el CRE existente sin reemitir.
 *
 * Descarga del QR:
 *   Si ARCA devuelve una URL de QR, la descarga y guarda como PNG local.
 */

const fs     = require('fs');
const path   = require('path');
const axios  = require('axios');
const wsaa   = require('./wsaa');
const ws     = require('./wsremcarne');
const logger = require('./logger');

// ─── Función principal ────────────────────────────────────────────────────────

/**
 * Genera un remito cárnico con protección anti-duplicación.
 *
 * @param {object} config — resultado de loadConfig()
 * @param {object} remito — datos del remito (ver estructura abajo)
 * @returns {object} resultado
 *
 * Estructura de remito:
 * {
 *   idReq:            number,   // xNroInternoRCarnico — correlativo único
 *   tipoMovimiento:   string,   // 'ENV' o 'PLA'
 *   categoriaEmisor:  number,   // 1=faenador, 4=abastecedor
 *   tipoReceptor:     string,   // 'MI' o 'RP'
 *   categoriaReceptor: number,  // 3=abastecedor, 1=frigorifico, 7=camara
 *   cuitReceptor:     string,
 *   codDomDestino:    string,
 *   cuitTransportista: string,
 *   cuitConductor:    string,
 *   fechaInicioViaje: string,   // 'YYYY-MM-DD'
 *   distanciaKm:      number,
 *   dominio:          string,   // patente (max 7 chars)
 *   mercaderias: [{
 *     codTipoProd: string,
 *     tropa:       number,
 *     kilos:       number,
 *     unidades:    number,
 *   }]
 * }
 */
async function emitirRemito(config, remito) {
  logger.info('=== INICIO emitirRemito ===', { idReq: remito.idReq });

  // ── Validaciones básicas ──────────────────────────────────────────────────
  if (!remito.idReq || remito.idReq <= 0) {
    throw new Error('idReq inválido — debe ser un número mayor a cero');
  }
  if (!remito.mercaderias || remito.mercaderias.length === 0) {
    throw new Error('El remito no tiene mercaderías');
  }
  if (!remito.cuitReceptor) {
    throw new Error('Falta el CUIT del receptor');
  }

  // ── Obtener token WSAA ────────────────────────────────────────────────────
  const auth = await wsaa.obtenerToken(config);

  // ── Anti-duplicación: consultar último remito en ARCA ────────────────────
  logger.info('Verificando último remito emitido en ARCA...');
  let ultimoRemito = null;
  try {
    ultimoRemito = await ws.consultarUltimoRemito(config, auth);
    logger.info('Último remito en ARCA', ultimoRemito || { mensaje: 'ninguno' });
  } catch (e) {
    // Si falla la consulta del último, lo logueamos pero no bloqueamos
    // Preferimos intentar emitir antes que dejar el transporte parado
    logger.warn('No se pudo consultar el último remito en ARCA (se continuará)', { error: e.message });
  }

  // ── ¿Ya fue emitido este idReq? ───────────────────────────────────────────
  if (ultimoRemito && ultimoRemito.idReq === remito.idReq) {
    logger.warn('DUPLICADO DETECTADO — ARCA ya tiene este idReq', {
      idReq:      remito.idReq,
      codRemito:  ultimoRemito.codRemito,
      cre:        ultimoRemito.cre,
    });

    const qrPath = await descargarQR(config, ultimoRemito.qrUrl);

    return {
      ok:        true,
      yaExistia: true,
      aviso:     `ATENCIÓN: Este remito ya fue emitido en ARCA. Se devuelve el CRE existente.`,
      origen:    'ARCA-CACHE',
      idReq:     remito.idReq,
      codRemito: ultimoRemito.codRemito,
      cre:       ultimoRemito.cre,
      qrUrl:     ultimoRemito.qrUrl,
      qrPath:    qrPath,
      estado:    ultimoRemito.estado,
      errores:   [],
    };
  }

  // ── Emitir remito nuevo ───────────────────────────────────────────────────
  logger.info('Emitiendo remito nuevo en ARCA...', { idReq: remito.idReq });
  const resultado = await ws.generarRemito(config, auth, remito);

  // ── Verificar resultado ───────────────────────────────────────────────────
  if (!resultado.cre || resultado.cre === '') {
    // ARCA no devolvió CRE — puede ser rechazo o error
    const errMsg = (resultado.errores && resultado.errores.length > 0)
      ? resultado.errores.map(function(e) { return e.codigo + ': ' + e.descripcion; }).join('; ')
      : 'Sin detalle';
    logger.error('ARCA no devolvió CRE', { resultado });
    return {
      ok:        false,
      yaExistia: false,
      origen:    'ARCA',
      idReq:     remito.idReq,
      codRemito: resultado.codRemito || '',
      cre:       '',
      qrUrl:     '',
      qrPath:    '',
      estado:    resultado.estado || 'RECHAZADO',
      errores:   resultado.errores || [],
      mensajeError: `ARCA rechazó el remito: ${errMsg}`,
    };
  }

  // ── Descargar imagen QR ───────────────────────────────────────────────────
  const qrPath = await descargarQR(config, resultado.qrUrl);

  logger.info('=== FIN emitirRemito OK ===', {
    idReq:     remito.idReq,
    codRemito: resultado.codRemito,
    cre:       resultado.cre,
  });

  return {
    ok:        true,
    yaExistia: false,
    origen:    'ARCA',
    idReq:     remito.idReq,
    codRemito: resultado.codRemito,
    cre:       resultado.cre,
    qrUrl:     resultado.qrUrl,
    qrPath:    qrPath,
    estado:    resultado.estado,
    errores:   resultado.errores || [],
  };
}

// ─── Consultar último remito emitido ─────────────────────────────────────────

async function obtenerUltimoRemito(config) {
  const auth = await wsaa.obtenerToken(config);
  return await ws.consultarUltimoRemito(config, auth);
}

// ─── Consultar remito por codRemito ───────────────────────────────────────────

async function consultarRemitoPorCodigo(config, codRemito) {
  const auth = await wsaa.obtenerToken(config);
  return await ws.consultarRemito(config, auth, codRemito);
}

// ─── Obtener destinos de un CUIT cliente ─────────────────────────────────────

async function obtenerDestinosCliente(config, cuitCliente) {
  const auth = await wsaa.obtenerToken(config);
  return await ws.consultarCodigosDomicilio(config, auth, cuitCliente);
}

// ─── Descarga del QR ─────────────────────────────────────────────────────────

async function descargarQR(config, qrUrl) {
  if (!qrUrl) {
    logger.warn('ARCA no devolvió URL de QR');
    return '';
  }

  try {
    logger.info('Descargando imagen QR...', { qrUrl });
    const response = await axios.get(qrUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
    });
    fs.writeFileSync(config.qrImagePath, response.data);
    logger.info('QR guardado', { path: config.qrImagePath });
    return config.qrImagePath;
  } catch (e) {
    logger.warn('No se pudo descargar la imagen QR', { error: e.message, qrUrl });
    return ''; // No es crítico — el codRemito y CRE son los importantes
  }
}

module.exports = {
  emitirRemito,
  obtenerUltimoRemito,
  consultarRemitoPorCodigo,
  obtenerDestinosCliente,
};
