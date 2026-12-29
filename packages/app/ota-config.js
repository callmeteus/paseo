module.exports = {
  // The user's homehost manifest endpoint. Empty disables OTA. Every APK and every
  // published update must be built with the same value, because it is part of the fingerprint.
  updateUrl: process.env.PASEO_OTA_URL ?? "",
  channels: ["stable", "nightly", "homolog"],
  defaultChannel: "homolog",
  channelHeader: "expo-channel-name",
  codeSigningKeyId: "main",
  codeSigningCertificatePath: "./certs/ota-code-signing-certificate.pem",
};
