"use client";

import { useEffect } from "react";
import useSettingsStore from "@/store/settingsStore";

// Display time zone dashboard-wide (settings.displayTimezone, IANA name).
// Empty/invalid = browser/system zone, i.e. the previous behavior.
export function isValidTimeZone(timeZone) {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

function withTimeZone(options, timeZone) {
  return isValidTimeZone(timeZone) ? { ...options, timeZone } : options;
}

export function formatDisplayDateTime(value, timeZone, options) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, withTimeZone(options, timeZone));
}

export function formatDisplayDate(value, timeZone, options) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, withTimeZone(options, timeZone));
}

// Current display zone from settings; fetches settings once on mount
// (coalesced/cached by the store) and re-renders when it changes.
export function useDisplayTimeZone() {
  const timeZone = useSettingsStore((s) => s.settings?.displayTimezone || "");
  const fetchSettings = useSettingsStore((s) => s.fetchSettings);
  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);
  return isValidTimeZone(timeZone) ? timeZone : "";
}
