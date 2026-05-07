import Constants from "expo-constants";
import { AppSettings } from "./types";

type AppExtra = {
  azureFunctionUrl?: string;
  authToken?: string;
};

const extra = (Constants.expoConfig?.extra ?? {}) as AppExtra;

export const defaultSettings: AppSettings = {
  userID: "",
  displayName: "",
  goalWeightKg: "",
  averageDailyCalorieTarget: "",
  weeklyCalorieBurnedTarget: "",
  azureFunctionUrl: extra.azureFunctionUrl ?? "",
  authToken: extra.authToken ?? "",
};
