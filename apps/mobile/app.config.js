const app = require("./app.json");
const pkg = require("./package.json");

const configuredVersionCode = Number.parseInt(process.env.LAY_ANDROID_VERSION_CODE || "1", 10);
const versionCode = Number.isSafeInteger(configuredVersionCode) && configuredVersionCode > 0
  ? configuredVersionCode
  : 1;

module.exports = {
  expo: {
    ...app.expo,
    version: pkg.version,
    plugins: [...app.expo.plugins, "./plugins/with-android-release-signing", "./plugins/with-android-debug-application-id"],
    android: {
      ...app.expo.android,
      versionCode,
    },
  },
};
