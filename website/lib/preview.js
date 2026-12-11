/**
 * True while building the preview site (preview.restrobomb.com). The
 * site-build runner sets SITE_PREVIEW=1 for preview builds and clears it for
 * live ones (server/src/services/siteBuildTarget.js). Read at build time:
 * the output is static, so there is no runtime switch.
 */
export const isPreview = () => process.env.SITE_PREVIEW === '1';
