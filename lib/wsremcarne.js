'use strict';

/**
 * wsremcarne.js — Comunicación con el WS Remito Electrónico Cárnico (ARCA)
 *
 * Operaciones implementadas:
 *   - generarRemito
 *   - consultarUltimoRemitoEmitido
 *   - consultarRemito (por codRemito)
 *   - consultarCodigosDomicilio (para obtener destinos del cliente)
 */

const axios  = require('axios');
const xml2js = require('xml2js');
const logger = require('./logger');

// ─── Helpers SOAP ─────────────────────────────────────────────────────────────

function authBlock(token, sign, cuit) {
  return `
    <authRequest>
      <token>${escapeXml(token)}</token>
      <sign>${escapeXml(sign)}</sign>
      <cuitRepresentada>${cuit}</cuitRepresentada>
    </authRequest>`;
}

function escapeXml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function envelope(body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope
  xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
  xmlns:rem="http://ar.gob.afip.wsremcarne/RemCarneService/">
  <soapenv:Header/>
  <soapenv:Body>
    ${body}
  </soapenv:Body>
</soapenv:Envelope>`;
}

async function llamarSOAP(url, soapAction, soapBody) {
  const xml = envelope(soapBody);
  logger.info(`SOAP → ${soapAction}`, { url });

  let response;
  try {
    response = await axios.post(url, xml, {
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        'SOAPAction':   `"${soapAction}"`,
      },
      timeout: 60000, // 60 segundos — ARCA puede ser lento
    });
  } catch (e) {
    if (e.code === 'ECONNABORTED') {
      throw new Error(`Timeout al llamar ARCA (${soapAction}). Verificá la conexión.`);
    }
    const msg = e.response
      ? `ARCA respondió status ${e.response.status}: ${String(e.response.data).slice(0, 500)}`
      : `Error de red: ${e.message}`;
    throw new Error(msg);
  }

  const parsed = await xml2js.parseStringPromise(response.data, {
    explicitArray: false,
    ignoreAttrs:   true,
    trim:          true,
  });

  // Detectar fault SOAP
  const body = (parsed['soapenv:Envelope'] && parsed['soapenv:Envelope']['soapenv:Body']) ||
               (parsed['SOAP-ENV:Envelope'] && parsed['SOAP-ENV:Envelope']['SOAP-ENV:Body']) ||
               (parsed['S:Envelope'] && parsed['S:Envelope']['S:Body']);

  if (!body) {
    throw new Error(`Respuesta SOAP inesperada de ARCA: ${response.data.slice(0, 500)}`);
  }

  const fault = body['soapenv:Fault'] || body['SOAP-ENV:Fault'] || body['S:Fault'];
  if (fault) {
    const faultstring = fault.faultstring || fault.message || JSON.stringify(fault);
    throw new Error(`Fault SOAP de ARCA: ${faultstring}`);
  }

  return body;
}

// ─── generarRemito ────────────────────────────────────────────────────────────

/**
 * @param {object} config
 * @param {{ token, sign }} auth
 * @param {object} remito — datos completos del remito
 * @returns {{ codRemito, cre, qrUrl, estado, autorizado, idReq }}
 */
async function generarRemito(config, auth, remito) {
  const mercaderias = remito.mercaderias.map((m, idx) => `
        <mercaderia>
          <orden>${idx + 1}</orden>
          <codTipoProd>${escapeXml(m.codTipoProd)}</codTipoProd>
          <tropa>${Math.max(1, parseInt(m.tropa) || 1)}</tropa>
          <kilos>${formatKilos(m.kilos)}</kilos>
          <unidades>${parseInt(m.unidades) || 0}</unidades>
        </mercaderia>`).join('');

  const soapBody = `
    <rem:generarRemitoRequest>
      ${authBlock(auth.token, auth.sign, config.cuit)}
      <idReq>${remito.idReq}</idReq>
      <remito>
        <tipoComprobante>${config.tipoComprobante}</tipoComprobante>
        <tipoMovimiento>${escapeXml(remito.tipoMovimiento || 'ENV')}</tipoMovimiento>
        <categoriaEmisor>${remito.categoriaEmisor || 1}</categoriaEmisor>
        <puntoEmision>${config.puntoEmision}</puntoEmision>
        <cuitTitularMercaderia>${config.cuit}</cuitTitularMercaderia>
        <tipoReceptor>${escapeXml(remito.tipoReceptor)}</tipoReceptor>
        <categoriaReceptor>${remito.categoriaReceptor}</categoriaReceptor>
        <cuitReceptor>${remito.cuitReceptor}</cuitReceptor>
        <codDomDestino>${remito.codDomDestino}</codDomDestino>
        <viaje>
          <cuitTransportista>${remito.cuitTransportista}</cuitTransportista>
          <cuitConductor>${remito.cuitConductor}</cuitConductor>
          <fechaInicioViaje>${remito.fechaInicioViaje}</fechaInicioViaje>
          <distanciaKm>${parseInt(remito.distanciaKm) || 0}</distanciaKm>
          <vehiculo>
            <dominioVehiculo>${escapeXml(remito.dominio ? remito.dominio.slice(0, 7) : '')}</dominioVehiculo>
          </vehiculo>
        </viaje>
        <arrayMercaderias>${mercaderias}
        </arrayMercaderias>
      </remito>
    </rem:generarRemitoRequest>`;

  const body = await llamarSOAP(
    config.wsremcarneUrl,
    'generarRemito',
    soapBody
  );

  const resp = body['rem:generarRemitoResponse'] ||
               body['generarRemitoResponse'];

  if (!resp) {
    throw new Error(`ARCA no devolvió generarRemitoResponse. Body: ${JSON.stringify(body)}`);
  }

  const resultado = resp['generarRemitoReturn'] || resp;

  // Extraer campos de la respuesta
  const remitoInner = resultado && resultado.remito;
  const estado    = (remitoInner && remitoInner.estado)    || (resultado && resultado.estado)    || '';
  const codRemito = (remitoInner && remitoInner.codRemito) || (resultado && resultado.codRemito) || '';
  const cre       = (remitoInner && remitoInner.cre)       || (resultado && resultado.cre)       || '';
  const qrUrl     = (remitoInner && remitoInner.codigoQR)  || (resultado && resultado.codigoQR)  || '';
  const errores   = extraerErrores(resultado);

  logger.info('generarRemito respuesta ARCA', { estado, codRemito, cre, errores });

  return { codRemito, cre, qrUrl, estado, errores, idReq: remito.idReq };
}

// ─── consultarUltimoRemitoEmitido ─────────────────────────────────────────────

/**
 * @param {object} config
 * @param {{ token, sign }} auth
 * @returns {{ codRemito, idReq, estado, cre, qrUrl } | null}
 */
async function consultarUltimoRemito(config, auth) {
  const soapBody = `
    <rem:consultarUltimoRemitoEmitidoRequest>
      ${authBlock(auth.token, auth.sign, config.cuit)}
      <tipoComprobante>${config.tipoComprobante}</tipoComprobante>
      <puntoEmision>${config.puntoEmision}</puntoEmision>
    </rem:consultarUltimoRemitoEmitidoRequest>`;

  const body = await llamarSOAP(
    config.wsremcarneUrl,
    'consultarUltimoRemitoEmitido',
    soapBody
  );

  const resp = body['rem:consultarUltimoRemitoEmitidoResponse'] ||
               body['consultarUltimoRemitoEmitidoResponse'];

  const resultado = (resp && resp['consultarUltimoRemitoEmitidoReturn']) || resp;
  if (!resultado) return null;

  const remito = (resultado && resultado.remito) || resultado;
  if (!remito || !remito.codRemito) return null;

  return {
    codRemito: remito.codRemito || '',
    idReq:     parseInt(remito.idReq) || 0,
    estado:    remito.estado || '',
    cre:       remito.cre || '',
    qrUrl:     remito.codigoQR || '',
  };
}

// ─── consultarRemito ──────────────────────────────────────────────────────────

/**
 * Consulta un remito específico por su codRemito.
 * @param {object} config
 * @param {{ token, sign }} auth
 * @param {string} codRemito
 * @returns {{ codRemito, idReq, estado, cre, qrUrl } | null}
 */
async function consultarRemito(config, auth, codRemito) {
  const soapBody = `
    <rem:consultarRemitoRequest>
      ${authBlock(auth.token, auth.sign, config.cuit)}
      <codRemito>${escapeXml(codRemito)}</codRemito>
    </rem:consultarRemitoRequest>`;

  const body = await llamarSOAP(
    config.wsremcarneUrl,
    'consultarRemito',
    soapBody
  );

  const resp = body['rem:consultarRemitoResponse'] ||
               body['consultarRemitoResponse'];

  const resultado = (resp && resp['consultarRemitoReturn']) || resp;
  if (!resultado) return null;

  const remito = (resultado && resultado.remito) || resultado;
  return {
    codRemito: remito.codRemito || codRemito,
    idReq:     parseInt(remito.idReq) || 0,
    estado:    remito.estado || '',
    cre:       remito.cre || '',
    qrUrl:     remito.codigoQR || '',
    errores:   extraerErrores(resultado),
  };
}

// ─── consultarCodigosDomicilio ────────────────────────────────────────────────

/**
 * Obtiene los códigos de domicilio habilitados para un CUIT cliente.
 * @param {object} config
 * @param {{ token, sign }} auth
 * @param {string} cuitCliente
 * @returns {Array<{ codigo, descripcion }>}
 */
async function consultarCodigosDomicilio(config, auth, cuitCliente) {
  const soapBody = `
    <rem:consultarCodigosDomicilioRequest>
      ${authBlock(auth.token, auth.sign, config.cuit)}
      <cuitTitularDomicilio>${cuitCliente}</cuitTitularDomicilio>
    </rem:consultarCodigosDomicilioRequest>`;

  const body = await llamarSOAP(
    config.wsremcarneUrl,
    'consultarCodigosDomicilio',
    soapBody
  );

  const resp = body['rem:consultarCodigosDomicilioResponse'] ||
               body['consultarCodigosDomicilioResponse'];

  const resultado = (resp && resp['consultarCodigosDomicilioReturn']) || resp;
  if (!resultado) return [];

  const arrayDom = resultado && resultado.arrayDomicilios;
  const items    = (arrayDom && arrayDom.domicilio) || [];
  const lista = Array.isArray(items) ? items : [items];

  return lista.map(d => ({
    codigo:      d.codDomDestino || d.codigo || '',
    descripcion: d.descripcion || '',
  }));
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatKilos(value) {
  const n = parseFloat(String(value).replace(',', '.')) || 0;
  return n.toFixed(2); // siempre con punto decimal
}

function extraerErrores(resultado) {
  if (!resultado) return [];
  const arrayErr = resultado && resultado.arrayErrores;
  const errores2 = resultado && resultado.errores;
  const errArray = (arrayErr && arrayErr.codigoDescripcion) ||
                   (errores2 && errores2.error) || [];
  const lista = Array.isArray(errArray) ? errArray : [errArray];
  return lista
    .filter(e => e && (e.codigo || e.descripcion))
    .map(e => ({ codigo: e.codigo || '', descripcion: e.descripcion || String(e) }));
}

module.exports = {
  generarRemito,
  consultarUltimoRemito,
  consultarRemito,
  consultarCodigosDomicilio,
};
