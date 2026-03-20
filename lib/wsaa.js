'use strict';

/**
 * wsaa.js — Autenticación WSAA de ARCA
 *
 * Genera el Token de Acceso (TA) usando el certificado .pfx de la empresa.
 * Cachea el token en disco — lo reutiliza mientras no expire (12hs).
 *
 * Sin dependencia de OpenSSL — usa node-forge para firmar el CMS.
 */

const fs       = require('fs');
const forge    = require('node-forge');
const axios    = require('axios');
const xml2js   = require('xml2js');
const logger   = require('./logger');

// ─── Generación del TRA (Token Request Authorization) ────────────────────────

/**
 * Genera el XML del TRA firmado con el certificado de la empresa.
 * @param {object} config
 * @returns {string} TRA en base64 (CMS firmado)
 */
function generarTRA(config) {
  const ahora      = new Date();
  const desde      = new Date(ahora.getTime() - 60 * 1000);          // -1 min (clock skew)
  const hasta      = new Date(ahora.getTime() + 12 * 60 * 60 * 1000); // +12hs

  const traXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<loginTicketRequest version="1.0">',
    '  <header>',
    `    <uniqueId>${Math.floor(ahora.getTime() / 1000)}</uniqueId>`,
    `    <generationTime>${desde.toISOString()}</generationTime>`,
    `    <expirationTime>${hasta.toISOString()}</expirationTime>`,
    '  </header>',
    `  <service>${config.wsremcarneServiceId}</service>`,
    '</loginTicketRequest>',
  ].join('\n');

  // Cargar el .pfx
  const pfxBuffer = fs.readFileSync(config.pfxPath);
  const pfxAsn1   = forge.asn1.fromDer(pfxBuffer.toString('binary'));
  // Usar el password tal cual viene del config — puede ser ' ' (espacio), '' o null
  const pfxPass = (config.pfxPassword !== undefined && config.pfxPassword !== null)
    ? config.pfxPassword
    : null;
  const pfx       = forge.pkcs12.pkcs12FromAsn1(pfxAsn1, pfxPass);

  // Extraer clave privada y certificado
  let privateKey = null;
  let certificate = null;

  for (const safeContent of pfx.safeContents) {
    for (const safeBag of safeContent.safeBags) {
      if (safeBag.type === forge.pki.oids.pkcs8ShroudedKeyBag ||
          safeBag.type === forge.pki.oids.keyBag) {
        privateKey = safeBag.key;
      }
      if (safeBag.type === forge.pki.oids.certBag) {
        certificate = safeBag.cert;
      }
    }
  }

  if (!privateKey || !certificate) {
    throw new Error('No se pudo extraer la clave privada o el certificado del archivo .pfx');
  }

  // Crear el CMS firmado (PKCS#7)
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(traXml, 'utf8');
  p7.addCertificate(certificate);
  p7.addSigner({
    key:         privateKey,
    certificate: certificate,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType,   value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest                               },
      { type: forge.pki.oids.signingTime,   value: new Date()           },
    ],
  });
  p7.sign();

  // Serializar a DER y codificar en base64
  const der    = forge.asn1.toDer(p7.toAsn1()).getBytes();
  const base64 = forge.util.encode64(der);

  return base64;
}

// ─── Cache de token ───────────────────────────────────────────────────────────

/**
 * Lee el token cacheado si existe y no expiró.
 */
function leerTokenCacheado(cachePath) {
  try {
    if (!fs.existsSync(cachePath)) return null;
    const data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const expira = new Date(data.expiresAt);
    const ahora  = new Date();
    // Margen de 5 minutos antes del vencimiento
    if (expira.getTime() - ahora.getTime() > 5 * 60 * 1000) {
      logger.info('Token WSAA desde cache', { expira: data.expiresAt });
      return { token: data.token, sign: data.sign };
    }
    logger.info('Token WSAA expirado, renovando...');
    return null;
  } catch {
    return null;
  }
}

/**
 * Guarda el token en disco.
 */
function guardarTokenCache(cachePath, token, sign, expiresAt) {
  try {
    fs.writeFileSync(cachePath, JSON.stringify({ token, sign, expiresAt }, null, 2), 'utf8');
  } catch (e) {
    logger.warn('No se pudo guardar el token cache', { error: e.message });
  }
}

// ─── Llamada al WSAA ──────────────────────────────────────────────────────────

/**
 * Llama al WSAA de ARCA con el TRA firmado y obtiene token + sign.
 */
async function llamarWSAA(wsaaUrl, traBase64) {
  const soapEnvelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope
  xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
  xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">
  <soapenv:Header/>
  <soapenv:Body>
    <wsaa:loginCms>
      <wsaa:in0>${traBase64}</wsaa:in0>
    </wsaa:loginCms>
  </soapenv:Body>
</soapenv:Envelope>`;

  let response;
  try {
    response = await axios.post(wsaaUrl, soapEnvelope, {
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        'SOAPAction':   '""',
      },
      timeout: 30000,
    });
  } catch (e) {
    const msg = e.response
      ? `WSAA respondió con status ${e.response.status}: ${e.response.data}`
      : `Error de red al llamar WSAA: ${e.message}`;
    throw new Error(msg);
  }

  // Parsear respuesta XML
  const parsed = await xml2js.parseStringPromise(response.data, { explicitArray: false });

  let loginTicketResponse;
  try {
    // Navegar por el SOAP envelope hasta el loginTicketResponse
    const body = parsed['soapenv:Envelope']['soapenv:Body'] ||
                 parsed['SOAP-ENV:Envelope']['SOAP-ENV:Body'];
    const loginReturn = body['loginCmsReturn'] ||
                        (body['ns1:loginCmsResponse'] && body['ns1:loginCmsResponse']['loginCmsReturn']) ||
                        (body['wsaa:loginCmsResponse'] && body['wsaa:loginCmsResponse']['loginCmsReturn']);

    const loginXml = (loginReturn && loginReturn['_']) || loginReturn;
    const loginParsed = await xml2js.parseStringPromise(loginXml, { explicitArray: false });
    loginTicketResponse = loginParsed['loginTicketResponse'];
  } catch (e) {
    throw new Error('No se pudo parsear la respuesta del WSAA: ' + e.message + '\nRespuesta: ' + response.data);
  }

  const credentials    = loginTicketResponse && loginTicketResponse.credentials;
  const header         = loginTicketResponse && loginTicketResponse.header;
  const token          = credentials && credentials.token;
  const sign           = credentials && credentials.sign;
  const generationTime = header && header.generationTime;
  const expirationTime = header && header.expirationTime;

  if (!token || !sign) {
    throw new Error(`WSAA no devolvió token/sign. Respuesta: ${JSON.stringify(loginTicketResponse)}`);
  }

  return { token, sign, generationTime, expirationTime };
}

// ─── API pública ──────────────────────────────────────────────────────────────

/**
 * Obtiene un token válido.
 * Primero intenta el cache, si no hay o expiró lo renueva.
 *
 * @param {object} config — resultado de loadConfig()
 * @returns {{ token: string, sign: string }}
 */
async function obtenerToken(config) {
  // 1. Intentar cache
  const cached = leerTokenCacheado(config.tokenCachePath);
  if (cached) return cached;

  // 2. Generar TRA y llamar al WSAA
  logger.info('Generando nuevo token WSAA...');
  const traBase64 = generarTRA(config);
  const { token, sign, expirationTime } = await llamarWSAA(config.wsaaUrl, traBase64);

  // 3. Guardar en cache
  guardarTokenCache(config.tokenCachePath, token, sign, expirationTime);
  logger.info('Token WSAA obtenido y cacheado', { expira: expirationTime });

  return { token, sign };
}

module.exports = { obtenerToken };
