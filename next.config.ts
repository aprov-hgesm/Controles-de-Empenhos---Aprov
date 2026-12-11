import type {NextConfig} from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Next.js version-skew protection: immutable build identity, not runtime secrets.
  deploymentId: process.env.NEXT_DEPLOYMENT_ID || undefined,
  // O endpoint PWA inclui a imagem PNG no output standalone do Cloud Run.
  // O arquivo é incluído somente na função do ícone, não em todas as funções.
  outputFileTracingIncludes: {
    '/api/install-icon/*': ['./public/emprovex-logo favicon.png'],
  },
  // O portal ocupa a raiz; a vitrine legada fica em /info.
  // O shell operacional, as APIs e os guards permanecem intactos.
  async rewrites() {
    return {
      // Mantém app/page.tsx inalterado por proteção do núcleo operacional.
      beforeFiles: [
        { source: '/', destination: '/portal' },
      ],
    };
  },
  async redirects() {
    return [
      // Next.js preserva parâmetros da query nos redirects; sem loops.
      { source: '/login', destination: '/aprovisionamento', permanent: false },
      { source: '/central-empenhos', destination: '/aprovisionamento', permanent: false },
      { source: '/institucional', destination: '/info', permanent: true },
      { source: '/hospitalar', destination: '/cozinha-dietetica', permanent: false },
      { source: '/adm-deposito', destination: '/central-depositos', permanent: true },
      { source: '/adm-deposito/:path*', destination: '/central-depositos/:path*', permanent: true },
      { source: '/central-mobile', destination: '/operador-movel', permanent: true },
      { source: '/central-mobile/:path*', destination: '/operador-movel/:path*', permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: '/aprovisionamento',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        source: '/cozinha-dietetica',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        // O alias histórico mantém no-store, mesmo antes do redirect.
        source: '/central-empenhos',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        // Painel fundador: HTML/RSC nunca pode ser reaproveitado entre revisões.
        source: '/controle-credito',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' }],
      },
      {
        source: '/admin',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        source: '/admin/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        source: '/central-depositos',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        source: '/central-depositos/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0, must-revalidate' },
        ],
      },
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(), geolocation=()',
          },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
          { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
        ],
      },
    ];
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**', // This allows any path under the hostname
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
        port: '',
        pathname: '/**',
      },
    ],
  },
  output: 'standalone',
  transpilePackages: ['motion'],
  webpack: (config, {dev}) => {
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
  },
};

export default nextConfig;
