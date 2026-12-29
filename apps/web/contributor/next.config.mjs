// Isolate the contributor routes and build cache from the installed/hosted app.
const nextConfig = {
  devIndicators: false,
  allowedDevOrigins: ['127.0.0.1'],
  experimental: { externalDir: true },
};
export default nextConfig;
