/** @type {import('next').NextConfig} */
const nextConfig = {
  // pdfkit reads its built-in font metrics (data/*.afm) from disk at runtime, which breaks when it is
  // bundled (the PDF export returned 500 with ENOENT .../data/Helvetica.afm). Load it from node_modules
  // instead and make sure the font files are shipped with that route's function.
  serverExternalPackages: ['pdfkit'],
  outputFileTracingIncludes: {
    '/api/timesheets/export': ['./node_modules/pdfkit/js/data/**/*'],
  },
}

module.exports = nextConfig
