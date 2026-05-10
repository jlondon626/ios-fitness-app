import { defaultSettings } from "./config";
import {
  AppBootstrap,
  Challenge,
  HealthExportBatchPayload,
  Leaderboard,
  LeaderboardKind,
  LeaderboardMessage,
  UserProfile,
} from "./types";

type RequestOptions = {
  body?: unknown;
  method?: "GET" | "POST" | "PATCH";
  query?: Record<string, string | number | undefined>;
};

export type ApiMutationResult = {
  status?: number;
  [key: string]: unknown;
};

function deriveApiBaseUrl(): string {
  const configuredUrl = defaultSettings.azureFunctionUrl.trim();
  if (!configuredUrl) {
    throw new Error("Azure Function URL is missing from the app configuration.");
  }

  const apiIndex = configuredUrl.indexOf("/api/");
  if (apiIndex >= 0) {
    return configuredUrl.slice(0, apiIndex + "/api".length).replace(/\/$/, "");
  }

  if (configuredUrl.endsWith("/api")) {
    return configuredUrl.replace(/\/$/, "");
  }

  return `${configuredUrl.replace(/\/$/, "")}/api`;
}

export function appendQueryParams(url: string, params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter((entry): entry is [string, string | number] => {
    return entry[1] !== undefined && entry[1] !== "";
  });

  if (entries.length === 0) {
    return url;
  }

  const separator = url.includes("?") ? "&" : "?";
  const query = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");

  return `${url}${separator}${query}`;
}

export function getHealthExportUrl(): string {
  return `${deriveApiBaseUrl()}/health-export`;
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = {};

  if (defaultSettings.authToken?.trim()) {
    headers.Authorization = `Bearer ${defaultSettings.authToken.trim()}`;
  }

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const url = appendQueryParams(`${deriveApiBaseUrl()}${path}`, options.query ?? {});
  const response = await fetch(url, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const parsed = await parseResponse(response);
  if (!response.ok) {
    const detail = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
    if (response.status === 403) {
      throw new Error(`API auth/config error: ${detail.slice(0, 300)}`);
    }

    throw new Error(`API ${method} ${path} returned ${response.status}: ${detail.slice(0, 300)}`);
  }

  return parsed as T;
}

export async function listUsers(): Promise<UserProfile[]> {
  const response = await apiRequest<UserProfile[] | { items?: UserProfile[]; users?: UserProfile[] }>("/users");
  return Array.isArray(response) ? response : response.users ?? response.items ?? [];
}

export async function createUser(input: {
  averageDailyCalorieTarget: number;
  goalWeightKg: number;
  name: string;
}): Promise<UserProfile> {
  const response = await apiRequest<UserProfile | { user?: UserProfile }>("/users", {
    method: "POST",
    body: {
      userID: input.name,
      displayName: input.name,
      timezone: "Europe/London",
      goalWeightKg: input.goalWeightKg,
      averageDailyCalorieTarget: input.averageDailyCalorieTarget,
      active: true,
    },
  });
  if (response && typeof response === "object" && "user" in response) {
    return (response.user as UserProfile | undefined) ?? {
      userID: input.name,
      displayName: input.name,
      goalWeightKg: input.goalWeightKg,
      averageDailyCalorieTarget: input.averageDailyCalorieTarget,
      active: true,
    };
  }

  return response as UserProfile;
}

export async function patchUser(
  userID: string,
  changes: Partial<Pick<UserProfile, "averageDailyCalorieTarget" | "goalWeightKg">>,
): Promise<UserProfile> {
  const response = await apiRequest<UserProfile | { user?: UserProfile }>(
    `/users/${encodeURIComponent(userID)}`,
    {
      method: "PATCH",
      body: changes,
    },
  );
  if (response && typeof response === "object" && "user" in response) {
    return (response.user as UserProfile | undefined) ?? { userID, ...changes };
  }

  return response as UserProfile;
}

export async function getBootstrap(userID: string): Promise<AppBootstrap> {
  return apiRequest<AppBootstrap>("/app/bootstrap", {
    query: { user_id: userID },
  });
}

export async function getCurrentOrUpcomingChallenge(): Promise<Challenge | null> {
  const response = await apiRequest<Challenge | { challenge?: Challenge | null } | null>(
    "/challenges/current-or-upcoming",
  );
  if (response && typeof response === "object" && "challenge" in response) {
    return (response.challenge as Challenge | null | undefined) ?? null;
  }

  return response as Challenge | null;
}

export async function getLatestLeaderboard(
  challengeID: string,
  kind: LeaderboardKind,
): Promise<Leaderboard | null> {
  const response = await apiRequest<Leaderboard | { leaderboard?: Leaderboard | null } | null>(
    `/challenges/${encodeURIComponent(challengeID)}/leaderboards/latest`,
    { query: { kind } },
  );
  if (response && typeof response === "object" && "leaderboard" in response) {
    return (response.leaderboard as Leaderboard | null | undefined) ?? null;
  }

  return response as Leaderboard | null;
}

export async function listLeaderboards(
  challengeID: string,
  kind?: LeaderboardKind,
): Promise<Leaderboard[]> {
  const response = await apiRequest<
    Leaderboard[] | { items?: Leaderboard[]; leaderboards?: Leaderboard[]; rows?: Leaderboard[] }
  >(`/challenges/${encodeURIComponent(challengeID)}/leaderboards`, {
    query: { kind },
  });

  if (Array.isArray(response)) {
    return response;
  }

  return response.leaderboards ?? response.items ?? response.rows ?? [];
}

export async function listLeaderboardMessages(
  challengeID: string,
  kind?: LeaderboardKind,
): Promise<LeaderboardMessage[]> {
  const response = await apiRequest<
    LeaderboardMessage[] | { items?: LeaderboardMessage[]; messages?: LeaderboardMessage[]; rows?: LeaderboardMessage[] }
  >(`/challenges/${encodeURIComponent(challengeID)}/leaderboard-messages`, {
    query: { kind },
  });

  if (Array.isArray(response)) {
    return response;
  }

  return response.messages ?? response.items ?? response.rows ?? [];
}

export async function getLeaderboardMessage(
  challengeID: string,
  leaderboard: Leaderboard,
): Promise<LeaderboardMessage | null> {
  const aiMessageId = leaderboard.aiMessageId?.trim();
  if (aiMessageId) {
    try {
      const response = await apiRequest<LeaderboardMessage | { message?: LeaderboardMessage | string }>(
        `/leaderboard-messages/${encodeURIComponent(aiMessageId)}`,
      );
      if (response && typeof response === "object" && "message" in response) {
        return typeof response.message === "string"
          ? { id: aiMessageId, message: response.message }
          : response.message ?? null;
      }

      return response as LeaderboardMessage;
    } catch {
      // Fall through to the challenge-scoped route below.
    }
  }

  const leaderboardID = leaderboard.leaderboardID ?? leaderboard.id;
  if (!leaderboardID) {
    return null;
  }

  const response = await apiRequest<LeaderboardMessage | { message?: LeaderboardMessage | string }>(
    `/challenges/${encodeURIComponent(challengeID)}/leaderboards/${encodeURIComponent(leaderboardID)}/message`,
  );
  if (response && typeof response === "object" && "message" in response) {
    return typeof response.message === "string"
      ? { leaderboardId: leaderboardID, message: response.message }
      : response.message ?? null;
  }

  return response as LeaderboardMessage;
}

export async function getMissingHealthDates(
  userID: string,
  startDate: string,
  endDate: string,
  todayDate: string,
): Promise<string[]> {
  const response = await apiRequest<{ missingDates?: unknown }>("/health-export", {
    query: {
      action: "missing-dates",
      user_id: userID,
      startDate,
      endDate,
      todayDate,
    },
  });

  if (!Array.isArray(response.missingDates)) {
    throw new Error("Missing-date lookup did not return a missingDates array.");
  }

  return response.missingDates.filter((date): date is string => typeof date === "string");
}

export async function postHealthExport(
  payload: HealthExportBatchPayload,
): Promise<ApiMutationResult> {
  const response = await apiRequest<ApiMutationResult | null>("/health-export", {
    method: "POST",
    body: payload,
  });
  return response && typeof response === "object" ? response : {};
}
