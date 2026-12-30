// Isolate the contributor routes and build cache from the installed/hosted app.
const nextConfig = {
  devIndicators: false,
  // On macOS, a quick save followed by a restore can miss the second
  // filesystem notification and leave the dashboard on the first edit.
  ...(process.platform === 'darwin' ? { watchOptions: { pollIntervalMs: 1000 } } : {}),
  allowedDevOrigins: ['127.0.0.1'],
  experimental: { externalDir: true },
};
export default nextConfig;
