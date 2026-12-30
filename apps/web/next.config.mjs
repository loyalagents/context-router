import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(webRoot, '../..');

const nextConfig = {
  eslint: { dirs: ['app', 'pages', 'components', 'lib', 'src', 'contributor'] },
  output: 'standalone',
  outputFileTracingRoot: repositoryRoot,
  experimental: { parallelServerBuildTraces: true, parallelServerCompiles: true },
};

export default nextConfig;
