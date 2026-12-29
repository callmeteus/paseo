const { SourceSkips } = require("expo/fingerprint");

module.exports = {
  // extra.diagnosticRevision and extra.diagnosticBuildTime change on every build, and version bumps and npm scripts are not native code.
  sourceSkips:
    SourceSkips.ExpoConfigExtraSection |
    SourceSkips.ExpoConfigVersions |
    SourceSkips.PackageJsonScriptsAll |
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun,
};
