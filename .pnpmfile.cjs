/**
 * Strips `sharp` (from Next.js and Miniflare, which pulls in LGPL-3.0-or-later
 * `@img/sharp-libvips-*` binaries) to enforce strict MIT/Apache-2.0/ISC/BSD/MPL-2.0
 * license purity per GEMINI.md. Image optimization is disabled in apps/web/next.config.ts.
 */
function readPackage(pkg) {
  if (pkg.name === "next" && pkg.optionalDependencies && pkg.optionalDependencies.sharp) {
    delete pkg.optionalDependencies.sharp;
  }
  if (pkg.name === "miniflare") {
    if (pkg.dependencies && pkg.dependencies.sharp) {
      delete pkg.dependencies.sharp;
    }
    if (pkg.optionalDependencies && pkg.optionalDependencies.sharp) {
      delete pkg.optionalDependencies.sharp;
    }
  }
  return pkg;
}

module.exports = {
  hooks: {
    readPackage,
  },
};
