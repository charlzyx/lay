const { withAppBuildGradle } = require("@expo/config-plugins");

const debugSigningConfig = `        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }`;

const releaseSigningConfig = `${debugSigningConfig}
        release {
            if (System.getenv("LAY_ANDROID_KEYSTORE_PATH")) {
                storeFile file(System.getenv("LAY_ANDROID_KEYSTORE_PATH"))
                storePassword System.getenv("LAY_ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("LAY_ANDROID_KEY_ALIAS")
                keyPassword System.getenv("LAY_ANDROID_KEY_PASSWORD")
            }
        }`;

module.exports = function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (next) => {
    let contents = next.modResults.contents;
    if (!contents.includes(releaseSigningConfig)) {
      if (!contents.includes(debugSigningConfig)) {
        throw new Error("Could not locate Android debug signing configuration");
      }
      contents = contents.replace(debugSigningConfig, releaseSigningConfig);
    }
    contents = contents.replace(
      "signingConfig signingConfigs.debug\n            def enableShrinkResources",
      "signingConfig System.getenv(\"LAY_ANDROID_KEYSTORE_PATH\") ? signingConfigs.release : signingConfigs.debug\n            def enableShrinkResources",
    );
    next.modResults.contents = contents;
    return next;
  });
};
