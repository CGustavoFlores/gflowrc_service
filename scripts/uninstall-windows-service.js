'use strict';

const Service = require('node-windows').Service;
const path    = require('path');

const svc = new Service({
  name:   'GFlowRC',
  script: path.join('C:\\', '_GflowRC', 'server.js'),
});

svc.on('uninstall', () => {
  console.log('✅ Servicio GFlowRC desinstalado correctamente.');
});

svc.uninstall();
