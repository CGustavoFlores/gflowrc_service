'use strict';

/**
 * Registra GFlowRC como servicio de Windows.
 * Ejecutar con: node scripts/install-windows-service.js
 * Requiere permisos de administrador.
 */

const Service = require('node-windows').Service;
const path    = require('path');

const svc = new Service({
  name:        'GFlowRC',
  description: 'GFlow - Servicio de Remito Electrónico Cárnico (WSREMCARNE/ARCA)',
  script:      path.join('C:\\', '_GflowRC', 'server.js'),
  nodeOptions: [],
  // Reintentar automáticamente si el proceso cae
  wait:        2,
  grow:        0.25,
  maxRestarts: 5,
});

svc.on('install', () => {
  console.log('✅ Servicio GFlowRC instalado correctamente.');
  console.log('   Iniciando el servicio...');
  svc.start();
});

svc.on('start', () => {
  console.log('✅ Servicio GFlowRC iniciado.');
  console.log('   Verificá en: http://127.0.0.1:3001/health');
});

svc.on('error', (err) => {
  console.error('❌ Error al instalar el servicio:', err);
});

svc.install();
