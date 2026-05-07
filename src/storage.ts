import AsyncStorage from "@react-native-async-storage/async-storage";
import { defaultSettings } from "./config";
import { AppSettings } from "./types";

const SETTINGS_KEY = "health-export:settings";

type StoredSettings = {
  userID?: string;
  displayName?: string;
  goalWeightKg?: string;
  averageDailyCalorieTarget?: string;
  weeklyCalorieTarget?: string;
  weeklyCalorieBurnedTarget?: string;
};

function toText(value: string | undefined): string {
  return typeof value === "string" ? value : "";
}

function toNumericSetting(value: string | undefined): string {
  return typeof value === "string" && /^\d+(\.\d+)?$/.test(value) ? value : "";
}

function weeklyToAverageDaily(value: string | undefined): string {
  const weeklyValue = toNumericSetting(value);
  if (!weeklyValue) {
    return "";
  }

  const averageDailyValue = Number(weeklyValue) / 7;
  return Number.isInteger(averageDailyValue)
    ? String(averageDailyValue)
    : averageDailyValue.toFixed(1);
}

export async function loadSettings(): Promise<AppSettings> {
  const raw = await AsyncStorage.getItem(SETTINGS_KEY);
  if (!raw) {
    return defaultSettings;
  }

  const stored = JSON.parse(raw) as StoredSettings & { personId?: string };

  return {
    ...defaultSettings,
    userID: toText(stored.userID ?? stored.personId),
    displayName: toText(stored.displayName ?? stored.userID ?? stored.personId),
    goalWeightKg: toNumericSetting(stored.goalWeightKg),
    averageDailyCalorieTarget:
      toNumericSetting(stored.averageDailyCalorieTarget) ||
      weeklyToAverageDaily(stored.weeklyCalorieTarget),
    weeklyCalorieBurnedTarget: toNumericSetting(stored.weeklyCalorieBurnedTarget),
  };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const storedSettings: StoredSettings = {
    userID: settings.userID.trim(),
    displayName: settings.displayName.trim(),
    goalWeightKg: settings.goalWeightKg.trim(),
    averageDailyCalorieTarget: settings.averageDailyCalorieTarget.trim(),
    weeklyCalorieBurnedTarget: settings.weeklyCalorieBurnedTarget.trim(),
  };

  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(storedSettings));
}

export async function clearSelectedUser(): Promise<void> {
  const current = await loadSettings();
  await saveSettings({
    ...current,
    userID: "",
    displayName: "",
    goalWeightKg: "",
    averageDailyCalorieTarget: "",
  });
}
