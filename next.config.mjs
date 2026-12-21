/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/chat": ["./SKILL.md"],
  },
};

export default nextConfig;
