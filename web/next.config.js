/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // Shared hosting runs the standalone build produced on the developer's
  // machine, so keep image handling in Node/JS instead of loading a
  // platform-specific native sharp binary.
  images: { unoptimized: true },

  async redirects() {
    return [
      {
        source: '/',
        destination: '/dashboard',
        permanent: true,
      },
      {
        source: '/android',
        destination: 'https://ecotext.dev/download',
        permanent: false,
      },
      // The invite itself lives behind ecotext.dev/discord, so it can rotate
      // in one place.
      {
        source: '/discord',
        destination: 'https://ecotext.dev/discord',
        permanent: false,
      },
    ]
  },
}



module.exports = nextConfig;
