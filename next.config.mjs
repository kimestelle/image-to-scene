/** @type {import('next').NextConfig} */
const nextConfig = {
  // transformers.js pulls in node-only deps; keep them out of the client bundle
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      sharp$: false,
      'onnxruntime-node$': false,
    };
    return config;
  },
};

export default nextConfig;
