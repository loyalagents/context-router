import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(webRoot, '../..');
// Only disposable CI builds opt in. With a custom webpack function Next
// requires an explicit build worker to keep both parallel options active.
const memoryCache = ['1', 'true'].includes(process.env.CI) && process.env.NODE_ENV === 'production' &&
  process.env.CR_CI_WEBPACK_CACHE === 'memory';

const nextConfig = {
  eslint: { dirs: ['app', 'pages', 'components', 'lib', 'src', 'contributor'] },
  output: 'standalone',
  outputFileTracingRoot: repositoryRoot,
  experimental: {
    parallelServerBuildTraces: true, parallelServerCompiles: true,
    ...(memoryCache && { webpackBuildWorker: true }),
  },
  ...(memoryCache && {
    webpack(config) {
      config.cache = { type: 'memory' };
      return config;
    },
  }),
};

export default nextConfig;
