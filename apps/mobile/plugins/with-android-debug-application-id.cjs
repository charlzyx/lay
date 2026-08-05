const { withAppBuildGradle } = require("expo/config-plugins");

const debugBuildType = `        debug {
            applicationIdSuffix ".debug"
            signingConfig signingConfigs.debug
        }`;

module.exports = function withAndroidDebugApplicationId(config) {
  return withAppBuildGradle(config, (next) => {
    const target = `        debug {
            signingConfig signingConfigs.debug
        }`;
    const contents = next.modResults.contents;
    if (contents.includes("applicationIdSuffix")) return next;
    if (!contents.includes(target)) {
      throw new Error("Could not locate Android debug buildType configuration");
    }
    next.modResults.contents = contents.replace(target, debugBuildType);
    return next;
  });
};
