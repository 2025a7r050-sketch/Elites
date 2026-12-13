const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

module.exports = function withCleartextTraffic(config) {
  return withAndroidManifest(config, (modConfig) => {
    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    mainApp.$['android:usesCleartextTraffic'] = 'true';
    return modConfig;
  });
};
