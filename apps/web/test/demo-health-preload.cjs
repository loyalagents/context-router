// Test-only native admission stand-in. Load after Next has initialized, just as
// the real composition does (Next installs its Date implementation at startup).
// Receipt, SQLite, browser sessions and MCP are real; there is no production hook.
const path = require('node:path');
const Module = require('node:module');
const load = Module._load;
let wrapped = false;
Module._load = function (request, ...args) {
  const value = load.call(this, request, ...args);
  if (!wrapped && request.endsWith('/bootstrap/local-ui.js') && value.createLocalUiApplication) {
    wrapped = true;
    const create = value.createLocalUiApplication;
    value.createLocalUiApplication = async (configuration, options) => {
      const admission = require('../../backend/dist/infrastructure/managed/managed-admission.js');
      const { readDemoSensitiveBinding } = await import('../../backend/scripts/demo/domain.mjs');
      const cap = { mode: 'demo', role: 'application', storeId: 'b'.repeat(32), installationId: 'a'.repeat(32), generation: 'c'.repeat(32) };
      const binding = await readDemoSensitiveBinding({ configuration, directory: path.join(path.dirname(configuration.stateRoot), 'demo'),
        installationId: cap.installationId, storeId: cap.storeId });
      admission.managedApplication = () => true;
      admission.managedCapability = () => cap;
      return create(configuration, { ...options, demoSensitive: binding });
    };
  }
  return value;
};
