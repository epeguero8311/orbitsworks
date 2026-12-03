import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  logging: {
    // Dev-only request log: don't print join code tokens (/j/{token}).
    incomingRequests: { ignore: [/^\/j\//] },
  },
};

// Local builds only: SENTRY_SKIP_UPLOAD=true in .env.local (not in git, not on
// App Hosting) = no Sentry release and no source map upload.
const skipSentryUpload = process.env.SENTRY_SKIP_UPLOAD === "true";

export default withSentryConfig(nextConfig, {
  ...(skipSentryUpload ? { sourcemaps: { disable: true } } : {}),

  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: "orbitsworks",

  project: "javascript-nextjs",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  tunnelRoute: "/monitoring",

  webpack: {
    ...(skipSentryUpload ? { unstable_sentryWebpackPluginOptions: { disable: true } } : {}),

    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  }
});
