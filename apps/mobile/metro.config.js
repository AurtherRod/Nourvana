// Monorepo-aware Metro config. @fitbro/shared uses NodeNext-style ".js" specifiers
// that point at ".ts" sources, so strip the extension when resolution fails.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// The repo root hoists React 19 for apps/admin, while this app uses React 18.
// Resolve these singletons from the mobile app so the bundle holds one copy.
const SINGLETONS = ["react", "react-dom", "react-native"];
const isSingleton = (name) =>
  SINGLETONS.some((pkg) => name === pkg || name.startsWith(pkg + "/"));
const projectOrigin = path.join(projectRoot, "package.json");

const defaultResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = defaultResolve ?? context.resolveRequest;
  if (isSingleton(moduleName)) {
    return resolve({ ...context, originModulePath: projectOrigin }, moduleName, platform);
  }
  try {
    return resolve(context, moduleName, platform);
  } catch (error) {
    if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
      return resolve(context, moduleName.slice(0, -3), platform);
    }
    throw error;
  }
};

module.exports = config;
