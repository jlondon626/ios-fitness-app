import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import "./src/background";
import {
  isBackgroundExportRegistered,
  registerBackgroundExport,
  unregisterBackgroundExport,
} from "./src/background";
import {
  createUser,
  getBootstrap,
  getCurrentOrUpcomingChallenge,
  getLeaderboardMessage,
  getLatestLeaderboard,
  listLeaderboardMessages,
  listUsers,
  patchUser,
} from "./src/api";
import { exportMissingDailyHealthData } from "./src/exporter";
import { isHealthKitAvailable, requestHealthPermissions } from "./src/health";
import { MANUAL_EXPORT_START_DATE } from "./src/manualExportConfig";
import { cancelWeeklySyncReminder, scheduleWeeklySyncReminder } from "./src/reminders";
import { clearSelectedUser, loadSettings, saveSettings } from "./src/storage";
import {
  AppBootstrap,
  AppSettings,
  Challenge,
  ChallengeRules,
  ForfeitDetails,
  ForfeitRule,
  Leaderboard,
  LeaderboardKind,
  LeaderboardMessage,
  LeaderboardRow,
  UserProfile,
} from "./src/types";

void SplashScreen.preventAutoHideAsync();

type StatusTone = "neutral" | "success" | "error";
type MainTab = "leaderboard" | "user" | "challenge" | "export";
type ResolvedLeaderboard = Leaderboard & {
  resolvedMessage?: string;
};

const LEADERBOARD_KINDS: { key: LeaderboardKind; label: string }[] = [
  { key: "week", label: "Weekly" },
  { key: "month", label: "Monthly" },
  { key: "final", label: "Final" },
];

const emptySettings: AppSettings = {
  userID: "",
  displayName: "",
  goalWeightKg: "",
  averageDailyCalorieTarget: "",
  weeklyCalorieBurnedTarget: "",
  azureFunctionUrl: "",
  authToken: "",
};

function getBootstrapUser(response: AppBootstrap): UserProfile | null {
  return response.user ?? response.currentUser ?? response.profile ?? null;
}

function getBootstrapChallenge(response: AppBootstrap): Challenge | null {
  return (
    response.activeOrUpcomingChallenge ??
    response.currentChallenge ??
    response.upcomingChallenge ??
    response.challenge ??
    null
  );
}

function getChallengeID(challenge: Challenge | null): string {
  return challenge?.challengeID || String(challenge?.id ?? "");
}

function getLeaderboardID(leaderboard: Leaderboard, index: number): string {
  return (
    leaderboard.leaderboardID ??
    leaderboard.id ??
    `${leaderboard.kind ?? "leaderboard"}-${leaderboard.periodStart ?? ""}-${leaderboard.periodEnd ?? ""}-${index}`
  );
}

function getLeaderboardRows(leaderboard: Leaderboard | null): LeaderboardRow[] {
  const rows = leaderboard?.rows ?? leaderboard?.rankings ?? leaderboard?.entries;
  return Array.isArray(rows) ? rows : [];
}

function getLeaderboardKindLabel(kind: unknown): string {
  if (kind === "leaderboard_week") {
    return "Weekly";
  }

  if (kind === "leaderboard_month") {
    return "Monthly";
  }

  if (kind === "leaderboard_final") {
    return "Final";
  }

  if (kind === "week") {
    return "Weekly";
  }

  if (kind === "month") {
    return "Monthly";
  }

  if (kind === "final") {
    return "Final";
  }

  return kind ? String(kind) : "Leaderboard";
}

function getRowUserName(row: LeaderboardRow): string {
  return row.displayName ?? row.display_name ?? row.userID ?? row.user_id ?? row.participantId ?? "Unknown user";
}

function getRowUserID(row: LeaderboardRow): string {
  return row.userID ?? row.user_id ?? row.participantId ?? "";
}

function getRowScore(row: LeaderboardRow): unknown {
  return row.score ?? row.periodPoints ?? row.weeklyPoints ?? row.totalScore ?? row.total_score;
}

function getNumericRowScore(row: LeaderboardRow): number {
  const score = Number(getRowScore(row));
  return Number.isFinite(score) ? score : 0;
}

function rankLeaderboardRows(rows: LeaderboardRow[]): LeaderboardRow[] {
  const sortedRows = [...rows].sort((left, right) => getNumericRowScore(right) - getNumericRowScore(left));
  let previousScore: number | null = null;
  let currentRank = 0;

  return sortedRows.map((row, index) => {
    const score = getNumericRowScore(row);
    if (previousScore === null || score !== previousScore) {
      currentRank = index + 1;
      previousScore = score;
    }

    return {
      ...row,
      rank: currentRank,
    };
  });
}

function getLeaderboardKind(leaderboard: Leaderboard): LeaderboardKind | string {
  if (leaderboard.leaderboardKind) {
    return leaderboard.leaderboardKind;
  }

  if (leaderboard.kind) {
    return leaderboard.kind;
  }

  if (leaderboard.type === "leaderboard_week") {
    return "week";
  }

  if (leaderboard.type === "leaderboard_month") {
    return "month";
  }

  if (leaderboard.type === "leaderboard_final") {
    return "final";
  }

  return "leaderboard";
}

function leaderboardMatchesKind(leaderboard: Leaderboard, kind: LeaderboardKind): boolean {
  const leaderboardKind = getLeaderboardKind(leaderboard);
  return leaderboardKind === kind;
}

function isHistoricalLeaderboard(leaderboard: Leaderboard): boolean {
  const leaderboardKind = getLeaderboardKind(leaderboard);
  const hasHistoricalType =
    leaderboard.type === "leaderboard_week" ||
    leaderboard.type === "leaderboard_month" ||
    leaderboard.type === "leaderboard_final";
  const hasMessageDocumentKind = Boolean(leaderboard.leaderboardKind);
  const hasHistoricalPeriod = Boolean(getLeaderboardPeriodStart(leaderboard) || getLeaderboardPeriodEnd(leaderboard));
  const looksLikePlaceholder =
    String(leaderboard.leaderboardID ?? leaderboard.id ?? "").startsWith("empty_") ||
    String(leaderboard.periodLabel ?? "").toLowerCase().includes("running tally") ||
    leaderboardKind === "current";

  return (
    !looksLikePlaceholder &&
    hasHistoricalPeriod &&
    (hasHistoricalType || hasMessageDocumentKind) &&
    (leaderboardKind === "week" || leaderboardKind === "month" || leaderboardKind === "final")
  );
}

function getLeaderboardPeriodStart(leaderboard: Leaderboard): string {
  return leaderboard.periodStartDate ?? leaderboard.periodStart ?? "";
}

function getLeaderboardPeriodEnd(leaderboard: Leaderboard): string {
  return leaderboard.periodEndDate ?? leaderboard.periodEnd ?? "";
}

function getLeaderboardTimestamp(leaderboard: Leaderboard): string {
  return leaderboard.generatedAt ?? leaderboard.aiMessageGeneratedAt ?? getLeaderboardPeriodEnd(leaderboard);
}

function sortLeaderboardsNewestFirst(leaderboards: Leaderboard[]): Leaderboard[] {
  return [...leaderboards].sort((left, right) => {
    const rightTime = Date.parse(getLeaderboardTimestamp(right)) || 0;
    const leftTime = Date.parse(getLeaderboardTimestamp(left)) || 0;
    return rightTime - leftTime;
  });
}

function hasLeaderboardMessage(leaderboard: ResolvedLeaderboard): boolean {
  return Boolean(getLeaderboardMessageText(leaderboard).trim());
}

function dedupeLeaderboards(leaderboards: ResolvedLeaderboard[]): ResolvedLeaderboard[] {
  const seen = new Set<string>();
  const deduped: ResolvedLeaderboard[] = [];

  for (const leaderboard of leaderboards) {
    const key = leaderboard.leaderboardID ?? leaderboard.id ?? leaderboard.aiMessageId;
    if (key && seen.has(key)) {
      continue;
    }

    if (key) {
      seen.add(key);
    }
    deduped.push(leaderboard);
  }

  return deduped;
}

function leaderboardFromMessage(message: LeaderboardMessage): ResolvedLeaderboard {
  return {
    aiMessageId: message.id,
    challengeID: message.challengeID,
    challengeId: message.challengeId,
    generatedAt: message.generatedAt,
    id: message.leaderboardId ?? message.id,
    kind: message.leaderboardKind,
    leaderboardID: message.leaderboardId,
    leaderboardKind: message.leaderboardKind,
    message: message.message,
    periodEndDate: message.periodEndDate,
    periodStartDate: message.periodStartDate,
    type: message.leaderboardType,
  };
}

function getLeaderboardMessageText(leaderboard: ResolvedLeaderboard | null): string {
  return leaderboard?.message ?? leaderboard?.aiMessage ?? leaderboard?.resolvedMessage ?? "";
}

function splitLeaderboardMessage(message: string): { body: string; label: string | null } {
  const normalized = message.trim();
  const prefix = "Competition leaderboard feedback";
  if (!normalized.toLowerCase().startsWith(prefix.toLowerCase())) {
    return { body: normalized, label: null };
  }

  return {
    body: normalized.slice(prefix.length).replace(/^\s+/, ""),
    label: prefix,
  };
}

function formatLeaderboardPeriod(leaderboard: Leaderboard): string {
  if (leaderboard.periodLabel) {
    return leaderboard.periodLabel;
  }

  const start = getLeaderboardPeriodStart(leaderboard);
  const end = getLeaderboardPeriodEnd(leaderboard);
  if (!start && !end) {
    return leaderboard.generatedAt ?? "No period set";
  }

  return [formatShortDate(start), formatShortDate(end)].filter(Boolean).join(" - ");
}

function formatShortDate(value: string): string {
  if (!value) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

async function resolveLeaderboardMessage(
  challengeID: string,
  leaderboard: Leaderboard,
): Promise<ResolvedLeaderboard> {
  if (leaderboard.message || leaderboard.aiMessage || !leaderboard.aiMessageId) {
    return leaderboard;
  }

  try {
    const messageDocument: LeaderboardMessage | null = await getLeaderboardMessage(
      challengeID,
      leaderboard,
    );
    return {
      ...leaderboard,
      resolvedMessage: messageDocument?.message,
    };
  } catch {
    return leaderboard;
  }
}

function getParticipantRows(challenge: Challenge | null): LeaderboardRow[] {
  if (!challenge) {
    return [];
  }

  const profiles = Array.isArray(challenge.participantProfiles)
    ? challenge.participantProfiles
    : challenge.participantProfiles && typeof challenge.participantProfiles === "object"
      ? Object.values(challenge.participantProfiles)
      : [];
  const participants = Array.isArray(challenge.participants) ? challenge.participants : [];
  const rows = profiles.length > 0 ? profiles : participants;

  return rows.map((participant, index) => {
    if (typeof participant === "string") {
      return {
        displayName: participant,
        rank: index + 1,
        score: 0,
        userID: participant,
      };
    }

    const rawParticipant = participant as UserProfile & { user_id?: unknown };
    const userID = rawParticipant.userID ?? String(rawParticipant.user_id ?? index + 1);
    return {
      displayName: rawParticipant.displayName ?? userID,
      rank: index + 1,
      score: 0,
      userID,
    };
  });
}

function toNumberText(value: number | string | undefined): string {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  return String(value);
}

function profileAverageDailyCalorieTarget(profile: UserProfile): number | undefined {
  if (typeof profile.averageDailyCalorieTarget === "number") {
    return profile.averageDailyCalorieTarget;
  }

  if (typeof profile.weeklyCalorieTarget === "number") {
    return profile.weeklyCalorieTarget / 7;
  }

  return undefined;
}

function parsePositiveNumber(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive number.`);
  }

  return parsed;
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return "Not set";
  }

  if (typeof value === "object") {
    return JSON.stringify(value);
  }

  return String(value);
}

type EnabledForfeit = {
  key: "weekly" | "monthly" | "championship";
  label: string;
  rule: ForfeitRule;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getForfeitDetails(challenge: Challenge): ForfeitDetails | null {
  const details = challenge.forfeitDetails ?? challenge.forfeits;
  return isRecord(details) ? (details as ForfeitDetails) : null;
}

function getEnabledForfeits(challenge: Challenge): EnabledForfeit[] {
  const details = getForfeitDetails(challenge);
  if (!details) {
    return [];
  }

  const knownForfeits: { key: EnabledForfeit["key"]; label: string }[] = [
    { key: "weekly", label: "Weekly" },
    { key: "monthly", label: "Monthly" },
    { key: "championship", label: "Championship" },
  ];

  return knownForfeits
    .map(({ key, label }) => {
      const rule = details[key];
      return isRecord(rule) && rule.enabled === true
        ? { key, label, rule: rule as ForfeitRule }
        : null;
    })
    .filter((forfeit): forfeit is EnabledForfeit => Boolean(forfeit));
}

function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return "";
  }

  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  const hourText = `${hours} hour${hours === 1 ? "" : "s"}`;
  return remainingMinutes > 0
    ? `${hourText} ${remainingMinutes} minute${remainingMinutes === 1 ? "" : "s"}`
    : hourText;
}

function formatMetricLabel(metric: string): string {
  const labels: Record<string, string> = {
    active_energy_kcal: "Active energy",
    exercise_minutes: "Exercise minutes",
    stand_hours: "Stand hours",
  };

  return labels[metric] ?? metric.replace(/_/g, " ");
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(emptySettings);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [leaderboard, setLeaderboard] = useState<ResolvedLeaderboard | null>(null);
  const [leaderboards, setLeaderboards] = useState<ResolvedLeaderboard[]>([]);
  const [leaderboardKind, setLeaderboardKind] = useState<LeaderboardKind>("week");
  const leaderboardKindRef = useRef<LeaderboardKind>("week");
  const [activeTab, setActiveTab] = useState<MainTab>("leaderboard");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [challengeLoading, setChallengeLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [autoExportEnabled, setAutoExportEnabled] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Loading app...");
  const [statusTone, setStatusTone] = useState<StatusTone>("neutral");

  const setupComplete = Boolean(settings.userID.trim());

  const showStatus = useCallback((message: string, tone: StatusTone = "neutral") => {
    setStatusMessage(message);
    setStatusTone(tone);
  }, []);

  const loadHistoricalLeaderboards = useCallback(
    async (challengeID: string, kind: LeaderboardKind) => {
      setHistoryLoading(true);
      try {
        const messageList = await listLeaderboardMessages(challengeID, kind);
        const messageLeaderboards = sortLeaderboardsNewestFirst(
          messageList
            .map(leaderboardFromMessage)
            .filter(
              (item) => isHistoricalLeaderboard(item) && leaderboardMatchesKind(item, kind),
            ),
        );

        setLeaderboards(dedupeLeaderboards(messageLeaderboards.filter(hasLeaderboardMessage)));
      } finally {
        setHistoryLoading(false);
      }
    },
    [],
  );

  const loadRunningTally = useCallback(async (challengeID: string) => {
    const runningTally = await getLatestLeaderboard(challengeID, "week");
    setLeaderboard(runningTally ? await resolveLeaderboardMessage(challengeID, runningTally) : null);
  }, []);

  const loadChallenge = useCallback(async () => {
    setChallengeLoading(true);
    try {
      const loadedChallenge = await getCurrentOrUpcomingChallenge();
      setChallenge(loadedChallenge);

      const challengeID = getChallengeID(loadedChallenge);
      if (challengeID) {
        const [runningResult, historyResult] = await Promise.allSettled([
          loadRunningTally(challengeID),
          loadHistoricalLeaderboards(challengeID, leaderboardKindRef.current),
        ]);
        if (runningResult.status === "rejected") {
          setLeaderboard(null);
        }
        if (historyResult.status === "rejected") {
          setLeaderboards([]);
        }
      } else {
        setLeaderboard(null);
        setLeaderboards([]);
      }
    } catch (error) {
      setChallenge(null);
      setLeaderboard(null);
      setLeaderboards([]);
      showStatus(error instanceof Error ? error.message : "Could not load challenge.", "error");
    } finally {
      setChallengeLoading(false);
    }
  }, [loadHistoricalLeaderboards, loadRunningTally, showStatus]);

  const loadUserApp = useCallback(
    async (userID: string): Promise<boolean> => {
      try {
        const bootstrap = await getBootstrap(userID);
        const backendUser = getBootstrapUser(bootstrap);
        const bootstrapChallenge = getBootstrapChallenge(bootstrap);

        if (backendUser) {
          setCurrentUser(backendUser);
          setSettings((current) => ({
            ...current,
            userID: backendUser.userID || userID,
            displayName: backendUser.displayName ?? backendUser.userID ?? userID,
            goalWeightKg: toNumberText(backendUser.goalWeightKg),
            averageDailyCalorieTarget: toNumberText(
              profileAverageDailyCalorieTarget(backendUser),
            ),
          }));
        } else {
          setCurrentUser((current) => current ?? { userID });
        }

        if (bootstrapChallenge) {
          setChallenge(bootstrapChallenge);
        }

        await loadChallenge();
        return true;
      } catch (error) {
        setCurrentUser((current) => current ?? { userID });
        showStatus(
          error instanceof Error
            ? `Using locally selected user. ${error.message}`
            : "Using locally selected user; backend bootstrap failed.",
          "error",
        );
        return false;
      }
    },
    [loadChallenge, showStatus],
  );

  useEffect(() => {
    async function hydrate() {
      try {
        const loadedSettings = await loadSettings();
        setSettings(loadedSettings);
        setAutoExportEnabled(await isBackgroundExportRegistered());

        let backendLoaded = false;
        if (loadedSettings.userID.trim()) {
          backendLoaded = await loadUserApp(loadedSettings.userID.trim());
        } else {
          try {
            setUsers(await listUsers());
          } catch (error) {
            showStatus(error instanceof Error ? error.message : "Could not load users.", "error");
          }
        }

        const available = await isHealthKitAvailable();
        if (!available) {
          showStatus("HealthKit is only available on a real iPhone.", "error");
        } else if (loadedSettings.userID.trim() && backendLoaded) {
          showStatus("App loaded.", "success");
        } else {
          showStatus("Select or create a user to continue.");
        }
      } catch (error) {
        showStatus(error instanceof Error ? error.message : "Could not load settings.", "error");
      } finally {
        setLoading(false);
      }
    }

    hydrate();
  }, [loadUserApp, showStatus]);

  useEffect(() => {
    if (!loading) {
      void SplashScreen.hideAsync();
    }
  }, [loading]);

  async function refreshUsers() {
    setBusy(true);
    try {
      setUsers(await listUsers());
      showStatus("Users refreshed.", "success");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not refresh users.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function selectUser(user: UserProfile) {
    const userID = user.userID.trim();
    if (!userID) {
      showStatus("Selected user is missing userID.", "error");
      return;
    }

    setBusy(true);
    try {
      const nextSettings = {
        ...settings,
        userID,
        displayName: user.displayName ?? userID,
        goalWeightKg: toNumberText(user.goalWeightKg),
        averageDailyCalorieTarget: toNumberText(profileAverageDailyCalorieTarget(user)),
      };
      await saveSettings(nextSettings);
      setSettings(nextSettings);
      setCurrentUser(user);
      setActiveTab("leaderboard");
      await loadUserApp(userID);
      showStatus(`Signed in as ${user.displayName ?? userID}.`, "success");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not select user.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function createAndSelectUser(input: {
    averageDailyCalorieTarget: string;
    goalWeightKg: string;
    name: string;
  }) {
    const name = input.name.trim();
    setBusy(true);
    try {
      if (!name) {
        throw new Error("Name is required.");
      }

      const goalWeightKg = parsePositiveNumber(input.goalWeightKg, "Goal weight");
      const averageDailyCalorieTarget = parsePositiveNumber(
        input.averageDailyCalorieTarget,
        "Average daily calorie target",
      );
      const user = await createUser({ name, goalWeightKg, averageDailyCalorieTarget });
      await selectUser(user);
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not create user.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveUserDetails(goalWeightKgText: string, averageDailyCalorieTargetText: string) {
    if (!settings.userID.trim()) {
      showStatus("Select a user before saving.", "error");
      return;
    }

    setBusy(true);
    try {
      const goalWeightKg = parsePositiveNumber(goalWeightKgText, "Goal weight");
      const averageDailyCalorieTarget = parsePositiveNumber(
        averageDailyCalorieTargetText,
        "Average daily calorie target",
      );

      const changes: Partial<Pick<UserProfile, "averageDailyCalorieTarget" | "goalWeightKg">> = {};
      if (goalWeightKg !== currentUser?.goalWeightKg) {
        changes.goalWeightKg = goalWeightKg;
      }
      if (averageDailyCalorieTarget !== profileAverageDailyCalorieTarget(currentUser ?? { userID: settings.userID })) {
        changes.averageDailyCalorieTarget = averageDailyCalorieTarget;
      }

      const patched =
        Object.keys(changes).length > 0
          ? await patchUser(settings.userID, changes)
          : {
              ...(currentUser ?? { userID: settings.userID }),
              goalWeightKg,
              averageDailyCalorieTarget,
            };

      const nextSettings = {
        ...settings,
        displayName: patched.displayName ?? settings.displayName,
        goalWeightKg: toNumberText(patched.goalWeightKg ?? goalWeightKg),
        averageDailyCalorieTarget: toNumberText(
          profileAverageDailyCalorieTarget(patched) ?? averageDailyCalorieTarget,
        ),
      };
      setCurrentUser(patched);
      setSettings(nextSettings);
      await saveSettings(nextSettings);
      showStatus("User details saved.", "success");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not save user.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function switchUser() {
    setBusy(true);
    try {
      await clearSelectedUser();
      setSettings({
        ...settings,
        userID: "",
        displayName: "",
        goalWeightKg: "",
        averageDailyCalorieTarget: "",
      });
      setCurrentUser(null);
      setChallenge(null);
      setLeaderboard(null);
      setLeaderboards([]);
      setUsers(await listUsers());
      showStatus("Choose another user.");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not switch user.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function allowHealthData() {
    setBusy(true);
    try {
      await requestHealthPermissions();
      showStatus("Health access granted.", "success");
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not request Health access.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function runExport() {
    setBusy(true);
    try {
      const results = await exportMissingDailyHealthData();
      const syncedDays = results.reduce((total, result) => total + result.payload.length, 0);
      showStatus(
        syncedDays > 0
          ? `Synced ${syncedDays} day${syncedDays === 1 ? "" : "s"}.`
          : `No missing or refreshable days found since ${MANUAL_EXPORT_START_DATE}.`,
        "success",
      );
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Export failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function toggleBackgroundExport() {
    setBusy(true);
    try {
      if (autoExportEnabled) {
        await unregisterBackgroundExport();
        await cancelWeeklySyncReminder();
        setAutoExportEnabled(false);
        showStatus("Automatic background export and weekly reminder disabled.", "success");
      } else {
        await requestHealthPermissions();
        await scheduleWeeklySyncReminder();
        await registerBackgroundExport();
        setAutoExportEnabled(true);
        showStatus(
          "Auto export enabled. iOS will periodically send the last 6 complete days plus today so far.",
          "success",
        );
      }
    } catch (error) {
      showStatus(error instanceof Error ? error.message : "Could not change auto export.", "error");
    } finally {
      setBusy(false);
    }
  }

  const changeLeaderboardKind = useCallback(async (kind: LeaderboardKind) => {
    leaderboardKindRef.current = kind;
    setLeaderboardKind(kind);
    setLeaderboards([]);
    const challengeID = getChallengeID(challenge);
    if (!challengeID) {
      setLeaderboards([]);
      return;
    }

    try {
      await loadHistoricalLeaderboards(challengeID, kind);
    } catch (error) {
      setLeaderboards([]);
      showStatus(
        error instanceof Error ? error.message : "Could not load historical leaderboards.",
        "error",
      );
    }
  }, [challenge, loadHistoricalLeaderboards, showStatus]);

  const refreshRunningTally = useCallback(async () => {
    const challengeID = getChallengeID(challenge);
    if (!challengeID) {
      setLeaderboard(null);
      return;
    }

    setChallengeLoading(true);
    try {
      await loadRunningTally(challengeID);
    } catch (error) {
      setLeaderboard(null);
      showStatus(
        error instanceof Error ? error.message : "Could not load running tally.",
        "error",
      );
    } finally {
      setChallengeLoading(false);
    }
  }, [challenge, loadRunningTally, showStatus]);

  if (loading) {
    return null;
  }

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.keyboard}
      >
        {setupComplete ? (
          <>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
              <Header title="Ash vs Jack" subtitle={currentUser?.displayName ?? settings.userID} />
              {activeTab === "leaderboard" ? (
                <LeaderboardTab
                  challenge={challenge}
                  kind={leaderboardKind}
                  leaderboard={leaderboard}
                  leaderboards={leaderboards}
                  historyLoading={historyLoading}
                  loading={challengeLoading}
                  onChangeKind={changeLeaderboardKind}
                  onRefreshRunningTally={refreshRunningTally}
                />
              ) : null}
              {activeTab === "user" ? (
                <UserDetailsTab
                  busy={busy}
                  currentUser={currentUser}
                  onSave={saveUserDetails}
                  onSwitchUser={switchUser}
                  settings={settings}
                />
              ) : null}
              {activeTab === "challenge" ? (
                <ChallengeTab
                  challenge={challenge}
                  loading={challengeLoading}
                  onRefresh={loadChallenge}
                />
              ) : null}
              {activeTab === "export" ? (
                <ExportSettingsTab
                  autoExportEnabled={autoExportEnabled}
                  busy={busy}
                  onAllowHealthData={allowHealthData}
                  onManualUpload={runExport}
                  onToggleAutoExport={toggleBackgroundExport}
                  userID={settings.userID}
                />
              ) : null}
              <StatusBox message={statusMessage} tone={statusTone} />
            </ScrollView>
            <TabBar activeTab={activeTab} onChange={setActiveTab} />
          </>
        ) : (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Header title="Ash vs Jack" subtitle="Setup" />
            <SetupScreen
              busy={busy}
              onCreate={createAndSelectUser}
              onRefreshUsers={refreshUsers}
              onSelectUser={selectUser}
              users={users}
            />
            <StatusBox message={statusMessage} tone={statusTone} />
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Header({ subtitle, title }: { subtitle: string; title: string }) {
  return (
    <View style={styles.header}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.subtitle}>{subtitle}</Text>
    </View>
  );
}

function SetupScreen({
  busy,
  onCreate,
  onRefreshUsers,
  onSelectUser,
  users,
}: {
  busy: boolean;
  onCreate: (input: { averageDailyCalorieTarget: string; goalWeightKg: string; name: string }) => void;
  onRefreshUsers: () => void;
  onSelectUser: (user: UserProfile) => void;
  users: UserProfile[];
}) {
  const [name, setName] = useState("");
  const [goalWeightKg, setGoalWeightKg] = useState("");
  const [averageDailyCalorieTarget, setAverageDailyCalorieTarget] = useState("");

  return (
    <>
      <View style={styles.panel}>
        <View style={styles.rowBetween}>
          <Text style={styles.sectionTitle}>Select Existing User</Text>
          <Pressable disabled={busy} onPress={onRefreshUsers} style={styles.smallButton}>
            <Text style={styles.smallButtonText}>Refresh</Text>
          </Pressable>
        </View>
        {users.length === 0 ? (
          <Text style={styles.mutedText}>No users returned by the backend yet.</Text>
        ) : (
          users.map((user) => (
            <Pressable
              disabled={busy}
              key={user.userID}
              onPress={() => onSelectUser(user)}
              style={styles.listItem}
            >
              <Text style={styles.listTitle}>{user.displayName ?? user.userID}</Text>
              <Text style={styles.listMeta}>{user.userID}</Text>
            </Pressable>
          ))
        )}
      </View>

      <View style={styles.panel}>
        <Text style={styles.sectionTitle}>Create New User</Text>
        <TextField label="Name" onChangeText={setName} placeholder="Jack" value={name} />
        <NumberField
          label="Goal weight kg"
          onChangeText={setGoalWeightKg}
          placeholder="87"
          value={goalWeightKg}
        />
        <NumberField
          label="Average daily calorie target"
          onChangeText={setAverageDailyCalorieTarget}
          placeholder="2400"
          value={averageDailyCalorieTarget}
        />
        <Pressable
          disabled={busy}
          onPress={() => onCreate({ name, goalWeightKg, averageDailyCalorieTarget })}
          style={[styles.primaryButton, busy && styles.disabledButton]}
        >
          <Text style={styles.primaryButtonText}>{busy ? "Working..." : "Create and Continue"}</Text>
        </Pressable>
      </View>
    </>
  );
}

function UserDetailsTab({
  busy,
  currentUser,
  onSave,
  onSwitchUser,
  settings,
}: {
  busy: boolean;
  currentUser: UserProfile | null;
  onSave: (goalWeightKg: string, averageDailyCalorieTarget: string) => void;
  onSwitchUser: () => void;
  settings: AppSettings;
}) {
  const [goalWeightKg, setGoalWeightKg] = useState(settings.goalWeightKg);
  const [averageDailyCalorieTarget, setAverageDailyCalorieTarget] = useState(
    settings.averageDailyCalorieTarget,
  );

  useEffect(() => {
    setGoalWeightKg(settings.goalWeightKg);
    setAverageDailyCalorieTarget(settings.averageDailyCalorieTarget);
  }, [settings.averageDailyCalorieTarget, settings.goalWeightKg]);

  return (
    <View style={styles.panel}>
      <Text style={styles.sectionTitle}>User Details</Text>
      <Detail label="Display name" value={currentUser?.displayName ?? settings.displayName} />
      {/* <Detail label="User ID" value={settings.userID} />
      <Detail label="Timezone" value={currentUser?.timezone} /> */}
      <NumberField
        label="Goal weight kg"
        onChangeText={setGoalWeightKg}
        placeholder="87"
        value={goalWeightKg}
      />
      <NumberField
        label="Average daily calorie target"
        onChangeText={setAverageDailyCalorieTarget}
        placeholder="2400"
        value={averageDailyCalorieTarget}
      />
      <Pressable
        disabled={busy}
        onPress={() => onSave(goalWeightKg, averageDailyCalorieTarget)}
        style={[styles.primaryButton, busy && styles.disabledButton]}
      >
        <Text style={styles.primaryButtonText}>{busy ? "Saving..." : "Save Changes"}</Text>
      </Pressable>
      {/* <Pressable disabled={busy} onPress={onSwitchUser} style={styles.secondaryButton}>
        <Text style={styles.secondaryButtonText}>Switch User</Text>
      </Pressable> */}
    </View>
  );
}

function LeaderboardTab({
  challenge,
  historyLoading,
  kind,
  leaderboard,
  leaderboards,
  loading,
  onChangeKind,
  onRefreshRunningTally,
}: {
  challenge: Challenge | null;
  historyLoading: boolean;
  kind: LeaderboardKind;
  leaderboard: ResolvedLeaderboard | null;
  leaderboards: ResolvedLeaderboard[];
  loading: boolean;
  onChangeKind: (kind: LeaderboardKind) => void;
  onRefreshRunningTally: () => void;
}) {
  const [expandedID, setExpandedID] = useState<string | null>(null);

  return (
    <>
      <RunningTallyPanel
        challenge={challenge}
        leaderboard={leaderboard}
        loading={loading}
        onRefresh={onRefreshRunningTally}
      />

      <HistoricalLeaderboardsPanel
        expandedID={expandedID}
        historyLoading={historyLoading}
        kind={kind}
        leaderboards={leaderboards}
        onChangeKind={onChangeKind}
        onToggleExpanded={setExpandedID}
      />
    </>
  );
}

function getRunningTallySignature(
  challenge: Challenge | null,
  leaderboard: ResolvedLeaderboard | null,
  loading: boolean,
): string {
  const rows = getLeaderboardRows(leaderboard);
  const rowSignature = rows
    .map((row) => `${getRowUserID(row) || getRowUserName(row)}:${getRowScore(row) ?? ""}`)
    .join("|");

  return [
    loading ? "loading" : "ready",
    getChallengeID(challenge),
    challenge?.name ?? "",
    leaderboard?.leaderboardID ?? leaderboard?.id ?? "",
    getLeaderboardPeriodStart(leaderboard ?? {}),
    getLeaderboardPeriodEnd(leaderboard ?? {}),
    rowSignature,
  ].join("::");
}

const RunningTallyPanel = memo(function RunningTallyPanel({
  challenge,
  leaderboard,
  loading,
  onRefresh,
}: {
  challenge: Challenge | null;
  leaderboard: ResolvedLeaderboard | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const runningRows = useMemo(() => {
    const rows = getLeaderboardRows(leaderboard);
    return rankLeaderboardRows(rows.length > 0 ? rows : getParticipantRows(challenge));
  }, [challenge, leaderboard]);

  return (
    <View style={styles.competitionPanel}>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>Scores</Text>
        <Pressable disabled={loading} onPress={onRefresh} style={styles.smallButton}>
          <Text style={styles.smallButtonText}>{loading ? "Loading" : "Refresh"}</Text>
        </Pressable>
      </View>
      {loading ? (
        <ActivityIndicator />
      ) : challenge ? (
        <>
          <Text style={styles.challengeName}>{challenge.name ?? "Current challenge"}</Text>
          {leaderboard ? (
            <Text style={styles.listMeta}>{formatLeaderboardPeriod(leaderboard)}</Text>
          ) : null}
          <LeaderboardRows
            rows={runningRows}
            emptyMessage="No participants are listed yet."
          />
        </>
      ) : (
        <Text style={styles.mutedText}>No active challenge leaderboard yet.</Text>
      )}
    </View>
  );
}, (previous, next) => {
  return getRunningTallySignature(previous.challenge, previous.leaderboard, previous.loading) ===
    getRunningTallySignature(next.challenge, next.leaderboard, next.loading);
});

function HistoricalLeaderboardsPanel({
  expandedID,
  historyLoading,
  kind,
  leaderboards,
  onChangeKind,
  onToggleExpanded,
}: {
  expandedID: string | null;
  historyLoading: boolean;
  kind: LeaderboardKind;
  leaderboards: ResolvedLeaderboard[];
  onChangeKind: (kind: LeaderboardKind) => void;
  onToggleExpanded: (id: string | null) => void;
}) {
  return (
    <View style={styles.panel}>
      <Text style={styles.sectionTitle}>Historical Leaderboards</Text>
      <LeaderboardKindControl kind={kind} onChangeKind={onChangeKind} />
      {historyLoading ? (
        <ActivityIndicator />
      ) : leaderboards.length === 0 ? (
        <Text style={styles.mutedText}>No previous {getLeaderboardKindLabel(kind).toLowerCase()} AI leaderboards are available yet.</Text>
      ) : (
        leaderboards.map((item, index) => {
          const id = getLeaderboardID(item, index);
          const expanded = expandedID === id;
          return (
            <LeaderboardAccordion
              expanded={expanded}
              key={id}
              leaderboard={item}
              onToggle={() => onToggleExpanded(expanded ? null : id)}
            />
          );
        })
      )}
    </View>
  );
}

function ChallengeTab({
  challenge,
  loading,
  onRefresh,
}: {
  challenge: Challenge | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  return (
    <View style={styles.competitionPanel}>
      <View style={styles.rowBetween}>
        <Text style={styles.sectionTitle}>Challenge</Text>
        <Pressable disabled={loading} onPress={onRefresh} style={styles.smallButton}>
          <Text style={styles.smallButtonText}>{loading ? "Loading" : "Refresh"}</Text>
        </Pressable>
      </View>
      {loading ? (
        <ActivityIndicator />
      ) : challenge ? (
        <>
          <Text style={styles.challengeName}>{challenge.name ?? "Unnamed challenge"}</Text>
          <View style={styles.statGrid}>
            <Detail label="Status" value={challenge.status} />
            <Detail label="Starts" value={challenge.startDate} />
            <Detail label="Ends" value={challenge.endDate} />
            <Detail label="Scoring" value={challenge.scoringVersion} />
          </View>
          <Text style={styles.subsectionTitle}>Participants</Text>
          <ParticipantList challenge={challenge} />
          <Text style={styles.subsectionTitle}>Rules</Text>
          <RulesList challenge={challenge} />
          <Text style={styles.subsectionTitle}>Forfeits</Text>
          <ForfeitList challenge={challenge} />
        </>
      ) : (
        <Text style={styles.mutedText}>No current or upcoming challenge yet.</Text>
      )}
    </View>
  );
}

function LeaderboardKindControl({
  kind,
  onChangeKind,
}: {
  kind: LeaderboardKind;
  onChangeKind: (kind: LeaderboardKind) => void;
}) {
  return (
    <View style={styles.segmentedControl}>
      {LEADERBOARD_KINDS.map((option) => {
        const active = option.key === kind;
        return (
          <Pressable
            key={option.key}
            onPress={() => onChangeKind(option.key)}
            style={[styles.segmentedOption, active && styles.segmentedOptionActive]}
          >
            <Text style={[styles.segmentedText, active && styles.segmentedTextActive]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function RulesList({ challenge }: { challenge: Challenge }) {
  const rules = challenge.rules;

  if (!rules) {
    return <Text style={styles.mutedText}>No rules have been published for this challenge yet.</Text>;
  }

  return (
    <View style={styles.rulesCard}>
      {rules.description ? (
        <Text style={styles.rulesSummary}>{rules.description}</Text>
      ) : null}
      {Array.isArray(rules.scoring) && rules.scoring.length > 0 ? (
        <RuleGroup items={rules.scoring} title="Scoring" />
      ) : null}
      {rules.tieBreaker ? <Detail label="Tie breaker" value={rules.tieBreaker} /> : null}
      {rules.healthDataWindow ? (
        <Detail label="Health data window" value={rules.healthDataWindow} />
      ) : null}
      <RuleSections rules={rules} />
      <MinimumDataRules rules={rules} />
      <CapsRules rules={rules} />
    </View>
  );
}

function RuleGroup({ items, title }: { items: string[]; title?: string }) {
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.ruleGroup}>
      {title ? <Text style={styles.ruleGroupTitle}>{title}</Text> : null}
      <View style={styles.ruleList}>
        {items.map((item, index) => (
          <View key={`${item}-${index}`} style={styles.ruleRow}>
            <Text style={styles.ruleBullet}>{index + 1}</Text>
            <Text style={styles.ruleText}>{item}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function RuleSections({ rules }: { rules: ChallengeRules }) {
  const sections = Array.isArray(rules.sections) ? rules.sections : [];
  if (sections.length === 0) {
    return null;
  }

  return (
    <View style={styles.ruleGroup}>
      {sections.map((section, index) => {
        const points = Array.isArray(section.points) ? section.points : [];
        return (
          <View key={`${section.title ?? "section"}-${index}`} style={styles.ruleSection}>
            {section.title ? <Text style={styles.ruleGroupTitle}>{section.title}</Text> : null}
            <RuleGroup items={points} />
          </View>
        );
      })}
    </View>
  );
}

function MinimumDataRules({ rules }: { rules: ChallengeRules }) {
  const minimumData = rules.minimumData;
  if (!minimumData) {
    return null;
  }

  const requiredMetrics = Array.isArray(minimumData.requiredDailyMetrics)
    ? minimumData.requiredDailyMetrics
    : [];

  return (
    <View style={styles.ruleGroup}>
      <Text style={styles.ruleGroupTitle}>Minimum Data</Text>
      {requiredMetrics.length > 0 ? (
        <View style={styles.chipRow}>
          {requiredMetrics.map((metric) => (
            <View key={metric} style={styles.metricChip}>
              <Text style={styles.metricChipText}>{formatMetricLabel(metric)}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {minimumData.missingMetricTreatment ? (
        <Detail label="Missing metrics" value={minimumData.missingMetricTreatment} />
      ) : null}
      {minimumData.missingDayTreatment ? (
        <Detail label="Missing days" value={minimumData.missingDayTreatment} />
      ) : null}
    </View>
  );
}

function CapsRules({ rules }: { rules: ChallengeRules }) {
  const caps = rules.caps;
  if (!caps) {
    return null;
  }

  return (
    <View style={styles.ruleGroup}>
      <Text style={styles.ruleGroupTitle}>Caps</Text>
      {caps.description ? <Text style={styles.ruleText}>{caps.description}</Text> : null}
      {caps.activeEnergy ? <Detail label="Active energy" value={caps.activeEnergy} /> : null}
      {caps.exerciseMinutes ? <Detail label="Exercise minutes" value={caps.exerciseMinutes} /> : null}
      {caps.standHours ? <Detail label="Stand hours" value={caps.standHours} /> : null}
    </View>
  );
}

function LeaderboardAccordion({
  expanded,
  leaderboard,
  onToggle,
}: {
  expanded: boolean;
  leaderboard: Leaderboard;
  onToggle: () => void;
}) {
  const message = getLeaderboardMessageText(leaderboard);
  const kindLabel = getLeaderboardKindLabel(getLeaderboardKind(leaderboard));
  const period = formatLeaderboardPeriod(leaderboard);

  return (
    <View style={styles.accordion}>
      <Pressable onPress={onToggle} style={styles.accordionHeader}>
        <View style={styles.leaderboardUser}>
          <Text style={styles.listTitle}>{kindLabel}</Text>
          <Text style={styles.listMeta}>{period}</Text>
        </View>
        <Text style={styles.accordionChevron}>{expanded ? "Hide" : "Show"}</Text>
      </Pressable>
      {expanded ? (
        <View style={styles.accordionBody}>
          <LeaderboardMessageCard message={message} />
        </View>
      ) : null}
    </View>
  );
}

function LeaderboardMessageCard({ message }: { message: string }) {
  if (!message.trim()) {
    return null;
  }

  const { body, label } = splitLeaderboardMessage(message);

  return (
    <View style={styles.messageCard}>
      {label ? <Text style={styles.messageLabel}>{label}</Text> : null}
      <Text style={styles.messageText}>{body}</Text>
    </View>
  );
}

function LeaderboardRows({
  emptyMessage,
  rows,
}: {
  emptyMessage: string;
  rows: LeaderboardRow[];
}) {
  if (rows.length === 0) {
    return emptyMessage ? <Text style={styles.mutedText}>{emptyMessage}</Text> : null;
  }

  return (
    <View style={styles.leaderboardRows}>
      {rows.map((row, index) => (
        <View key={`${getRowUserID(row) || getRowUserName(row)}-${index}`} style={styles.leaderboardRow}>
          <Text style={styles.rankText}>{row.rank ?? index + 1}</Text>
          <View style={styles.leaderboardUser}>
            <Text style={styles.listTitle}>{getRowUserName(row)}</Text>
          </View>
          <Text style={styles.scoreText}>{formatValue(getRowScore(row))}</Text>
        </View>
      ))}
    </View>
  );
}

function ForfeitList({ challenge }: { challenge: Challenge }) {
  const enabledForfeits = getEnabledForfeits(challenge);

  if (enabledForfeits.length === 0) {
    return <Text style={styles.mutedText}>No active forfeits set for this challenge.</Text>;
  }

  return (
    <View style={styles.forfeitGrid}>
      {enabledForfeits.map((forfeit) => (
        <ForfeitCard key={forfeit.key} forfeit={forfeit} />
      ))}
    </View>
  );
}

function ForfeitCard({ forfeit }: { forfeit: EnabledForfeit }) {
  const { key, label, rule } = forfeit;

  return (
    <View style={styles.forfeitCard}>
      <Text style={styles.forfeitTitle}>{label}</Text>
      {rule.description ? (
        <Text style={styles.forfeitDescription}>{rule.description}</Text>
      ) : (
        <Text style={styles.mutedText}>No description provided.</Text>
      )}

      {key === "weekly" && rule.messageTemplate ? (
        <Detail label="Acknowledgement" value={rule.messageTemplate} />
      ) : null}

      {key === "monthly" && rule.forfeitItem ? (
        <Detail label="Forfeit item" value={rule.forfeitItem} />
      ) : null}
      {key === "monthly" && typeof rule.minimumWearTimeMinutes === "number" ? (
        <Detail label="Wear time" value={formatDuration(rule.minimumWearTimeMinutes)} />
      ) : null}

      {key === "championship" && typeof rule.spendLimitGBP === "number" ? (
        <Detail label="Spend limit" value={`\u00a3${rule.spendLimitGBP}`} />
      ) : null}
      {key === "championship" && Array.isArray(rule.logisticsExamples) && rule.logisticsExamples.length > 0 ? (
        <View style={styles.chipRow}>
          {rule.logisticsExamples.map((example) => (
            <View key={example} style={styles.chip}>
              <Text style={styles.chipText}>{example}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ParticipantList({ challenge }: { challenge: Challenge }) {
  const profiles = Array.isArray(challenge.participantProfiles)
    ? challenge.participantProfiles
    : challenge.participantProfiles && typeof challenge.participantProfiles === "object"
      ? Object.values(challenge.participantProfiles)
      : [];
  const participants = Array.isArray(challenge.participants) ? challenge.participants : [];

  if (profiles.length === 0 && participants.length === 0) {
    return <Text style={styles.mutedText}>No participants listed.</Text>;
  }

  const rows = profiles.length > 0 ? profiles : participants;

  return (
    <View style={styles.participantGrid}>
      {rows.map((participant, index) => {
        if (typeof participant === "string") {
          return (
            <View key={`${participant}-${index}`} style={styles.participantCard}>
              <Text style={styles.listTitle}>{participant}</Text>
            </View>
          );
        }

        const rawParticipant = participant as UserProfile & { user_id?: unknown };
        const userID = rawParticipant.userID ?? String(rawParticipant.user_id ?? index + 1);
        const displayName = participant.displayName ?? userID;
        return (
          <View key={`${userID}-${index}`} style={styles.participantCard}>
            <Text style={styles.listTitle}>{displayName}</Text>
            <Text style={styles.listMeta}>{userID}</Text>
          </View>
        );
      })}
    </View>
  );
}

function ExportSettingsTab({
  autoExportEnabled,
  busy,
  onAllowHealthData,
  onManualUpload,
  onToggleAutoExport,
  userID,
}: {
  autoExportEnabled: boolean;
  busy: boolean;
  onAllowHealthData: () => void;
  onManualUpload: () => void;
  onToggleAutoExport: () => void;
  userID: string;
}) {
  return (
    <View style={styles.panel}>
      <Text style={styles.sectionTitle}>Export Settings</Text>
      <Detail label="Exporting as" value={userID} />
      <Pressable
        disabled={busy}
        onPress={onAllowHealthData}
        style={[styles.primaryButton, busy && styles.disabledButton]}
      >
        <Text style={styles.primaryButtonText}>Allow Health Data</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={onManualUpload}
        style={[styles.primaryButton, busy && styles.disabledButton]}
      >
        <Text style={styles.primaryButtonText}>{busy ? "Working..." : "Sync Missing Dates"}</Text>
      </Pressable>
      <Pressable
        disabled={busy}
        onPress={onToggleAutoExport}
        style={[styles.toggle, autoExportEnabled && styles.toggleOn, busy && styles.disabledButton]}
      >
        <View style={[styles.toggleKnob, autoExportEnabled && styles.toggleKnobOn]} />
        <Text style={[styles.toggleText, autoExportEnabled && styles.toggleTextOn]}>
          {autoExportEnabled ? "Auto Export Enabled" : "Auto Export Disabled"}
        </Text>
      </Pressable>
      <Text style={styles.mutedText}>
        Manual sync checks Cosmos for missing dates since {MANUAL_EXPORT_START_DATE}, and refreshes
        today so far when the backend returns it. Auto export sends the last 6 complete days plus today so far whenever iOS
        wakes the background task.
      </Text>
    </View>
  );
}

function TabBar({
  activeTab,
  onChange,
}: {
  activeTab: MainTab;
  onChange: (tab: MainTab) => void;
}) {
  const tabs: { key: MainTab; label: string }[] = [
    { key: "leaderboard", label: "Scores" },
    { key: "user", label: "User" },
    { key: "challenge", label: "Challenge" },
    { key: "export", label: "Export" },
  ];

  return (
    <View style={styles.tabBar}>
      {tabs.map((tab) => {
        const active = activeTab === tab.key;
        return (
          <Pressable
            key={tab.key}
            onPress={() => onChange(tab.key)}
            style={[
              styles.tabButton,
              active && styles.tabButtonActive,
              active && tab.key === "leaderboard" && styles.tabButtonActiveGold,
            ]}
          >
            <Text
              style={[
                styles.tabText,
                active && styles.tabTextActive,
                active && tab.key === "leaderboard" && styles.tabTextActiveGold,
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TextField({
  label,
  onChangeText,
  placeholder,
  value,
}: {
  label: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  return (
    <View style={styles.form}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        autoCapitalize="words"
        onChangeText={onChangeText}
        placeholder={placeholder}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

function NumberField({
  label,
  onChangeText,
  placeholder,
  value,
}: {
  label: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  return (
    <View style={styles.form}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        keyboardType="decimal-pad"
        onChangeText={(text) => onChangeText(text.replace(/[^0-9.]/g, ""))}
        placeholder={placeholder}
        style={styles.input}
        value={value}
      />
    </View>
  );
}

function Detail({ label, value }: { label: string; value: unknown }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{formatValue(value)}</Text>
    </View>
  );
}

function StatusBox({ message, tone }: { message: string; tone: StatusTone }) {
  return (
    <View style={[styles.status, styles[tone]]}>
      <Text style={styles.statusText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: "#f6f7f9",
  },
  keyboard: {
    flex: 1,
  },
  content: {
    gap: 18,
    padding: 20,
    paddingBottom: 108,
  },
  loadingScreen: {
    alignItems: "center",
    backgroundColor: "#f6f7f9",
    flex: 1,
    gap: 12,
    justifyContent: "center",
  },
  loadingText: {
    color: "#536170",
    fontSize: 15,
  },
  header: {
    gap: 4,
    paddingTop: 12,
  },
  title: {
    color: "#111827",
    fontSize: 34,
    fontWeight: "800",
  },
  subtitle: {
    color: "#536170",
    fontSize: 16,
  },
  panel: {
    backgroundColor: "#ffffff",
    borderColor: "#d8dee7",
    borderRadius: 8,
    borderWidth: 1,
    gap: 14,
    padding: 16,
  },
  competitionPanel: {
    backgroundColor: "#fffaf0",
    borderColor: "#f0c36a",
    borderRadius: 8,
    borderWidth: 1,
    gap: 14,
    padding: 16,
  },
  sectionTitle: {
    color: "#111827",
    fontSize: 18,
    fontWeight: "800",
  },
  subsectionTitle: {
    color: "#293241",
    fontSize: 14,
    fontWeight: "800",
    marginTop: 4,
  },
  challengeName: {
    color: "#111827",
    fontSize: 26,
    fontWeight: "900",
  },
  form: {
    gap: 8,
  },
  label: {
    color: "#2f3a45",
    fontSize: 13,
    fontWeight: "700",
  },
  input: {
    backgroundColor: "#ffffff",
    borderColor: "#d4dae2",
    borderRadius: 8,
    borderWidth: 1,
    color: "#111827",
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  rowBetween: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
  },
  segmentedControl: {
    backgroundColor: "#f3e4ad",
    borderColor: "#e7c25f",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    padding: 4,
  },
  segmentedOption: {
    alignItems: "center",
    borderRadius: 6,
    flex: 1,
    justifyContent: "center",
    minHeight: 38,
  },
  segmentedOptionActive: {
    backgroundColor: "#ffffff",
  },
  segmentedText: {
    color: "#5c4100",
    fontSize: 13,
    fontWeight: "800",
  },
  segmentedTextActive: {
    color: "#111827",
  },
  smallButton: {
    alignItems: "center",
    backgroundColor: "#e8edf3",
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 34,
    paddingHorizontal: 12,
  },
  smallButtonText: {
    color: "#1f2a37",
    fontSize: 13,
    fontWeight: "800",
  },
  primaryButton: {
    alignItems: "center",
    backgroundColor: "#1d4ed8",
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 16,
  },
  primaryButtonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800",
  },
  secondaryButton: {
    alignItems: "center",
    backgroundColor: "#eef2f7",
    borderRadius: 8,
    justifyContent: "center",
    minHeight: 48,
    paddingHorizontal: 16,
  },
  secondaryButtonText: {
    color: "#1f2a37",
    fontSize: 15,
    fontWeight: "800",
  },
  disabledButton: {
    opacity: 0.45,
  },
  listItem: {
    backgroundColor: "#f8fafc",
    borderColor: "#e1e7ef",
    borderRadius: 8,
    borderWidth: 1,
    gap: 3,
    padding: 12,
  },
  listTitle: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "800",
  },
  listMeta: {
    color: "#617080",
    fontSize: 13,
  },
  mutedText: {
    color: "#536170",
    fontSize: 14,
    lineHeight: 20,
  },
  detail: {
    gap: 3,
  },
  detailLabel: {
    color: "#617080",
    fontSize: 12,
    fontWeight: "800",
    textTransform: "uppercase",
  },
  detailValue: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "700",
  },
  statGrid: {
    gap: 12,
  },
  rulesCard: {
    backgroundColor: "#ffffff",
    borderColor: "#ecd18a",
    borderRadius: 8,
    borderWidth: 1,
    gap: 12,
    padding: 12,
  },
  rulesSummary: {
    color: "#293241",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 22,
  },
  ruleGroup: {
    gap: 10,
  },
  ruleGroupTitle: {
    color: "#111827",
    fontSize: 15,
    fontWeight: "900",
  },
  ruleSection: {
    gap: 8,
  },
  ruleList: {
    gap: 8,
  },
  ruleRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 10,
  },
  ruleBullet: {
    backgroundColor: "#f5c542",
    borderRadius: 8,
    color: "#211700",
    fontSize: 12,
    fontWeight: "900",
    minWidth: 24,
    overflow: "hidden",
    paddingVertical: 4,
    textAlign: "center",
  },
  ruleText: {
    color: "#344152",
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  participantGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  participantCard: {
    backgroundColor: "#ffffff",
    borderColor: "#ecd18a",
    borderRadius: 8,
    borderWidth: 1,
    minWidth: "46%",
    padding: 12,
  },
  forfeitGrid: {
    gap: 10,
  },
  forfeitCard: {
    backgroundColor: "#ffffff",
    borderColor: "#ecd18a",
    borderRadius: 8,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
  forfeitTitle: {
    color: "#111827",
    fontSize: 16,
    fontWeight: "900",
  },
  forfeitDescription: {
    color: "#344152",
    fontSize: 14,
    lineHeight: 20,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    backgroundColor: "#fff1c7",
    borderColor: "#e7c25f",
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipText: {
    color: "#5c4100",
    fontSize: 13,
    fontWeight: "800",
  },
  metricChip: {
    backgroundColor: "#eef4ff",
    borderColor: "#c8dbff",
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  metricChipText: {
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: "800",
  },
  leaderboardRow: {
    alignItems: "center",
    borderBottomColor: "#e6ebf2",
    borderBottomWidth: 1,
    flexDirection: "row",
    gap: 12,
    paddingVertical: 10,
  },
  rankText: {
    color: "#1d4ed8",
    fontSize: 18,
    fontWeight: "900",
    width: 32,
  },
  leaderboardUser: {
    flex: 1,
  },
  leaderboardRows: {
    gap: 2,
  },
  accordion: {
    backgroundColor: "#f8fafc",
    borderColor: "#e1e7ef",
    borderRadius: 8,
    borderWidth: 1,
    overflow: "hidden",
  },
  accordionHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    minHeight: 54,
    padding: 12,
  },
  accordionBody: {
    gap: 10,
    padding: 12,
    paddingTop: 0,
  },
  accordionChevron: {
    color: "#1d4ed8",
    fontSize: 13,
    fontWeight: "900",
  },
  messageCard: {
    backgroundColor: "#ffffff",
    borderColor: "#ecd18a",
    borderRadius: 8,
    borderWidth: 1,
    gap: 8,
    padding: 12,
  },
  messageLabel: {
    color: "#5c4100",
    fontSize: 12,
    fontWeight: "900",
    textTransform: "uppercase",
  },
  messageText: {
    color: "#111827",
    fontSize: 15,
    lineHeight: 22,
  },
  scoreText: {
    color: "#111827",
    fontSize: 16,
    fontWeight: "900",
  },
  toggle: {
    alignItems: "center",
    backgroundColor: "#e8edf3",
    borderColor: "#cfd7e2",
    borderRadius: 8,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    minHeight: 54,
    paddingHorizontal: 12,
  },
  toggleOn: {
    backgroundColor: "#eaf7ef",
    borderColor: "#a7dfba",
  },
  toggleKnob: {
    backgroundColor: "#8a97a6",
    borderRadius: 14,
    height: 28,
    width: 28,
  },
  toggleKnobOn: {
    backgroundColor: "#17823b",
  },
  toggleText: {
    color: "#2f3a45",
    fontSize: 15,
    fontWeight: "800",
  },
  toggleTextOn: {
    color: "#11602d",
  },
  tabBar: {
    backgroundColor: "#ffffff",
    borderTopColor: "#d8dee7",
    borderTopWidth: 1,
    bottom: 0,
    flexDirection: "row",
    gap: 8,
    left: 0,
    padding: 12,
    position: "absolute",
    right: 0,
  },
  tabButton: {
    alignItems: "center",
    borderRadius: 8,
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
  },
  tabButtonActive: {
    backgroundColor: "#1d4ed8",
  },
  tabButtonActiveGold: {
    backgroundColor: "#f5c542",
  },
  tabText: {
    color: "#526172",
    fontSize: 14,
    fontWeight: "800",
  },
  tabTextActive: {
    color: "#ffffff",
  },
  tabTextActiveGold: {
    color: "#211700",
  },
  status: {
    borderRadius: 8,
    borderWidth: 1,
    padding: 14,
  },
  neutral: {
    backgroundColor: "#edf4ff",
    borderColor: "#bfd7ff",
  },
  success: {
    backgroundColor: "#eef9f2",
    borderColor: "#b9e8c9",
  },
  error: {
    backgroundColor: "#fff1f0",
    borderColor: "#ffc5c0",
  },
  statusText: {
    color: "#25313d",
    fontSize: 14,
    lineHeight: 20,
  },
});
