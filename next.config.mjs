/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  serverExternalPackages: ['mysql2'],
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    serverActions: {
      bodySizeLimit: '25mb',
    },
  },
  // Hostinger's CDN answers some requests for file names with brackets (from
  // routes such as vehicles/[id]) with 404, which breaks the page.
  webpack(config, { dev, isServer }) {
    if (!dev && !isServer) {
      const pattern = config.output.filename;
      config.output.filename = (data) =>
        (typeof pattern === 'function' ? pattern(data) : pattern).replace(
          '[name]',
          () => String(data.chunk?.name ?? '[name]').replace(/[[\]()]/g, '_'),
        );
    }
    return config;
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'self'" },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      // Uploaded SVGs may contain scripts: never run them when opened directly.
      {
        source: '/api/files/:path*',
        headers: [{ key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      // The reset link carries a secret token in its address.
      { source: '/admin/reset', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ];
  },
};

export default nextConfig;
