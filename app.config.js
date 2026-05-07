require("dotenv").config({ quiet: true });

module.exports = {
  expo: {
    name: "Jack vs Ash",
    slug: "health-data-export",
    version: "1.0.0",
    orientation: "portrait",
    icon: "./assets/icon.png",
    userInterfaceStyle: "light",
    newArchEnabled: false,
    splash: {
      image: "./assets/splash-icon.png",
      resizeMode: "contain",
      backgroundColor: "#ffffff",
    },
    ios: {
      supportsTablet: true,
      bundleIdentifier: "com.healthdataexport.app",
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSHealthShareUsageDescription:
          "Allow Jack vs Ash to read active energy, exercise time, and stand hours for the weekly fitness leaderboard.",
        NSHealthUpdateUsageDescription:
          "Jack vs Ash does not write health data.",
        UIBackgroundModes: ["fetch"],
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: "./assets/adaptive-icon.png",
        backgroundColor: "#ffffff",
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
    },
    web: {
      favicon: "./assets/favicon.png",
    },
    plugins: [
      [
        "react-native-health",
        {
          healthSharePermission: "Allow Jack vs Ash to read active energy, exercise time, and stand time so it can send your daily export to your configured Azure Function.",
          healthUpdatePermission: "Jack vs Ash does not write health data.",
        },
      ],
      "expo-background-fetch",
      "expo-task-manager",
      [
        "expo-notifications",
        {
          sounds: [],
        },
      ],
    ],
    extra: {
      azureFunctionUrl: process.env.AZURE_FUNCTION_URL ?? "",
      authToken: process.env.AUTH_TOKEN ?? "",
      eas: {
        projectId: "66167c70-0e63-4d11-8a05-e25d0e42391a",
      },
    },
  },
};
