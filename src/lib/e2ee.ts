"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export const E2EE_PREFIX = "enc:v1:";
export const LOCKED_PLACEHOLDER = "🔒 Locked — enter passphrase";

const VERIFIER_TEXT = "minaflow-e2ee-v1";
const LOCAL_META_PREFIX = "minaflow.e2ee.v1:";
const LEGACY_SESSION_PREFIX = "minaflow.e2ee.session.v1:";
const DEVICE_DB_NAME = "minaflow-e2ee";
const DEVICE_DB_VERSION = 1;
const DEVICE_STORE_NAME = "device-keys";
const DEVICE_FALLBACK_PREFIX = "minaflow.e2ee.device.v1:";
const SALT_BYTES = 16;
const IV_BYTES = 12;
const PBKDF2_ITERATIONS = 250_000;

export type E2EEState = {
  loaded: boolean;
  enabled: boolean;
  unlocked: boolean;
  salt: string | null;
  epoch: number;
};

type StoredMeta = {
  enabled: boolean;
  salt: string;
  verifier: string | null;
};

type DeviceKeyRecord = {
  uid: string;
  salt: string;
  verifier: string | null;
  key: CryptoKey;
};

type FallbackKeyRecord = {
  salt: string;
  verifier: string | null;
  key: string;
};

type TableName = "tasks" | "subtasks" | "habits";

type RowChange = {
  table: TableName;
  id: string;
  oldPatch: Record<string, string | null>;
  newPatch: Record<string, string | null>;
};

let memoryState: E2EEState = {
  loaded: false,
  enabled: false,
  unlocked: false,
  salt: null,
  epoch: 0,
};
let cryptoKey: CryptoKey | null = null;
let currentVerifier: string | null = null;
let currentUid: string | null = null;
let initPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function getE2EEState() {
  return memoryState;
}

export function subscribeE2EE(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((fn) => fn());
}

export function isEncryptedValue(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(E2EE_PREFIX);
}

export function isE2EEEnabled() {
  return memoryState.enabled;
}

export function isE2EEUnlocked() {
  return memoryState.enabled && memoryState.unlocked;
}

export function isE2EELocked() {
  return memoryState.enabled && !memoryState.unlocked;
}

export function isLockedText(value: string | null | undefined): boolean {
  return value === LOCKED_PLACEHOLDER;
}

export function validatePassphrase(passphrase: string): string | null {
  if (passphrase.length < 8) return "Passphrase must be at least 8 characters.";
  if (passphrase.length > 128) return "Passphrase must be 128 characters or fewer.";
  return null;
}

function getCryptoObj(): Crypto {
  if (typeof window === "undefined" || !window.crypto) {
    throw new Error("Web Crypto is not available in this browser.");
  }
  return window.crypto;
}

function getSubtle(): SubtleCrypto {
  const c = getCryptoObj();
  if (!c.subtle) throw new Error("Web Crypto is not available in this browser.");
  return c.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveKey(
  passphrase: string,
  saltB64: string,
  extractable = false
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  const salt = base64ToBytes(saltB64) as BufferSource;
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    extractable,
    ["encrypt", "decrypt"]
  );
}

async function importRawKey(rawB64: string): Promise<CryptoKey> {
  const subtle = getSubtle();
  const raw = base64ToBytes(rawB64) as BufferSource;
  return subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptWithKey(key: CryptoKey, plaintext: string): Promise<string> {
  const subtle = getSubtle();
  const iv = getCryptoObj().getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = await subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const cipherBytes = new Uint8Array(encrypted);
  const combined = new Uint8Array(IV_BYTES + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, IV_BYTES);
  return E2EE_PREFIX + bytesToBase64(combined);
}

async function decryptWithKey(key: CryptoKey, value: string): Promise<string> {
  if (!isEncryptedValue(value)) return value;
  const subtle = getSubtle();
  const payload = base64ToBytes(value.slice(E2EE_PREFIX.length));
  if (payload.length <= IV_BYTES) throw new Error("Encrypted value is malformed.");
  const iv = payload.slice(0, IV_BYTES) as BufferSource;
  const ciphertext = payload.slice(IV_BYTES) as BufferSource;
  const plain = await subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plain);
}

async function verifyKey(key: CryptoKey, verifier: string | null): Promise<boolean> {
  if (!verifier) return true;
  try {
    return (await decryptWithKey(key, verifier)) === VERIFIER_TEXT;
  } catch {
    return false;
  }
}

function metaKey(uid: string) {
  return LOCAL_META_PREFIX + uid;
}

function readLocalMeta(uid: string): StoredMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(metaKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMeta>;
    if (!parsed || parsed.enabled !== true || typeof parsed.salt !== "string" || !parsed.salt) {
      return null;
    }
    return {
      enabled: true,
      salt: parsed.salt,
      verifier: typeof parsed.verifier === "string" && parsed.verifier ? parsed.verifier : null,
    };
  } catch {
    return null;
  }
}

function writeLocalMeta(uid: string, meta: StoredMeta) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(metaKey(uid), JSON.stringify(meta));
  } catch {
    /* quota or private mode */
  }
}

function clearLocalMeta(uid: string | null) {
  if (typeof window === "undefined" || !uid) return;
  try {
    window.localStorage.removeItem(metaKey(uid));
  } catch {
    /* ignore */
  }
}

function legacySessionKey(uid: string) {
  return LEGACY_SESSION_PREFIX + uid;
}

function clearLegacySession(uid: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (uid) {
      window.sessionStorage.removeItem(legacySessionKey(uid));
      return;
    }
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i);
      if (k?.startsWith(LEGACY_SESSION_PREFIX)) window.sessionStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

function fallbackKeyName(uid: string) {
  return DEVICE_FALLBACK_PREFIX + uid;
}

function readFallbackKey(uid: string): FallbackKeyRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(fallbackKeyName(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FallbackKeyRecord>;
    if (
      typeof parsed.salt !== "string" ||
      !parsed.salt ||
      typeof parsed.key !== "string" ||
      !parsed.key
    ) {
      return null;
    }
    return {
      salt: parsed.salt,
      verifier:
        typeof parsed.verifier === "string" && parsed.verifier ? parsed.verifier : null,
      key: parsed.key,
    };
  } catch {
    return null;
  }
}

function clearFallbackKey(uid: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (uid) {
      window.localStorage.removeItem(fallbackKeyName(uid));
      return;
    }
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(DEVICE_FALLBACK_PREFIX)) window.localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

function isCryptoKeyLike(value: unknown): value is CryptoKey {
  if (typeof value !== "object" || value === null) return false;
  const key = value as CryptoKey & { algorithm?: { name?: unknown } };
  return (
    key.type === "secret" &&
    key.algorithm?.name === "AES-GCM" &&
    Array.isArray(key.usages)
  );
}

function openDeviceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DEVICE_DB_NAME, DEVICE_DB_VERSION);
    } catch (e) {
      reject(e);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DEVICE_STORE_NAME)) {
        db.createObjectStore(DEVICE_STORE_NAME, { keyPath: "uid" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open device key storage."));
    request.onblocked = () => reject(new Error("Device key storage is blocked."));
  });
}

async function idbGetDeviceKey(uid: string): Promise<DeviceKeyRecord | null> {
  const db = await openDeviceDb();
  try {
    return await new Promise<DeviceKeyRecord | null>((resolve, reject) => {
      const tx = db.transaction(DEVICE_STORE_NAME, "readonly");
      let result: DeviceKeyRecord | null = null;
      const request = tx.objectStore(DEVICE_STORE_NAME).get(uid);
      request.onsuccess = () => {
        const value = request.result as Partial<DeviceKeyRecord> | undefined;
        if (
          value &&
          typeof value.uid === "string" &&
          typeof value.salt === "string" &&
          isCryptoKeyLike(value.key)
        ) {
          result = {
            uid: value.uid,
            salt: value.salt,
            verifier:
              typeof value.verifier === "string" && value.verifier ? value.verifier : null,
            key: value.key,
          };
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error ?? new Error("Could not read device key."));
      tx.onabort = () => reject(tx.error ?? new Error("Could not read device key."));
    });
  } finally {
    db.close();
  }
}

async function idbPutDeviceKey(record: DeviceKeyRecord): Promise<void> {
  const db = await openDeviceDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEVICE_STORE_NAME, "readwrite");
      tx.objectStore(DEVICE_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not save device key."));
      tx.onabort = () => reject(tx.error ?? new Error("Could not save device key."));
    });
  } finally {
    db.close();
  }
}

async function idbDeleteDeviceKey(uid: string): Promise<void> {
  const db = await openDeviceDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(DEVICE_STORE_NAME, "readwrite");
      tx.objectStore(DEVICE_STORE_NAME).delete(uid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not remove device key."));
      tx.onabort = () => reject(tx.error ?? new Error("Could not remove device key."));
    });
  } finally {
    db.close();
  }
}

async function clearPersistedDeviceKey(uid: string | null): Promise<void> {
  clearLegacySession(uid);
  clearFallbackKey(uid);
  if (!uid) return;
  try {
    await idbDeleteDeviceKey(uid);
  } catch (e) {
    console.warn("[E2EE] Could not remove saved device key:", e);
  }
}

async function persistDeviceKey(
  uid: string,
  key: CryptoKey,
  salt: string,
  verifier: string | null,
  passphrase: string
): Promise<void> {
  const record: DeviceKeyRecord = { uid, salt, verifier, key };
  try {
    await idbPutDeviceKey(record);
    clearFallbackKey(uid);
    clearLegacySession(uid);
    return;
  } catch (e) {
    console.warn("[E2EE] IndexedDB unavailable, falling back to localStorage:", e);
  }
  try {
    const exportable = await deriveKey(passphrase, salt, true);
    const raw = new Uint8Array(await getSubtle().exportKey("raw", exportable));
    window.localStorage.setItem(
      fallbackKeyName(uid),
      JSON.stringify({ salt, verifier, key: bytesToBase64(raw) })
    );
    clearLegacySession(uid);
  } catch (e) {
    console.warn("[E2EE] Could not persist device unlock key:", e);
  }
}

async function readPersistedDeviceKey(
  uid: string,
  salt: string,
  verifier: string | null
): Promise<CryptoKey | null> {
  try {
    const record = await idbGetDeviceKey(uid);
    if (record) {
      if (
        record.salt === salt &&
        isCryptoKeyLike(record.key) &&
        (await verifyKey(record.key, record.verifier ?? verifier))
      ) {
        clearFallbackKey(uid);
        return record.key;
      }
      try {
        await idbDeleteDeviceKey(uid);
      } catch {
        /* ignore stale record cleanup failure */
      }
    }
  } catch (e) {
    console.warn("[E2EE] IndexedDB key lookup failed:", e);
  }

  const fallback = readFallbackKey(uid);
  if (fallback && fallback.salt === salt) {
    try {
      const key = await importRawKey(fallback.key);
      if (await verifyKey(key, fallback.verifier ?? verifier)) {
        return key;
      }
    } catch {
      /* fall through to cleanup */
    }
  }
  if (fallback) clearFallbackKey(uid);
  return null;
}

async function updateUserMetadata(data: Record<string, unknown>): Promise<string | null> {
  try {
    const sb = supabaseBrowser();
    const { error } = await sb.auth.updateUser({ data });
    if (error) return error.message;
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not update account privacy settings.";
  }
}

async function getUid(): Promise<string | null> {
  if (currentUid) return currentUid;
  try {
    const sb = supabaseBrowser();
    const { data } = await sb.auth.getUser();
    currentUid = data.user?.id ?? null;
    return currentUid;
  } catch {
    return null;
  }
}

function clearPlainCache() {
  if (typeof window === "undefined") return;
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k?.startsWith("mf:")) window.localStorage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

async function canDecryptExistingData(key: CryptoKey): Promise<boolean> {
  try {
    const sb = supabaseBrowser();
    const [tasksRes, subsRes, habitsRes] = await Promise.all([
      sb.from("tasks").select("title,description,notes").limit(50),
      sb.from("subtasks").select("title").limit(100),
      sb.from("habits").select("name").limit(50),
    ]);
    const values: unknown[] = [];
    for (const row of (tasksRes.data ?? []) as Record<string, unknown>[]) {
      values.push(row.title, row.description, row.notes);
    }
    for (const row of (subsRes.data ?? []) as Record<string, unknown>[]) {
      values.push(row.title);
    }
    for (const row of (habitsRes.data ?? []) as Record<string, unknown>[]) {
      values.push(row.name);
    }
    for (const value of values) {
      if (isEncryptedValue(value)) {
        await decryptWithKey(key, value);
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function deriveAndVerifyKey(
  passphrase: string,
  salt: string,
  verifier: string | null
): Promise<CryptoKey | null> {
  const key = await deriveKey(passphrase, salt);
  if (verifier) return (await verifyKey(key, verifier)) ? key : null;
  return (await canDecryptExistingData(key)) ? key : null;
}

async function transformValue(
  value: string | null | undefined,
  oldKey: CryptoKey,
  newKey: CryptoKey | null
): Promise<string | null | undefined> {
  if (typeof value !== "string" || !isEncryptedValue(value)) return value;
  const plain = await decryptWithKey(oldKey, value);
  if (!newKey) return plain;
  return encryptWithKey(newKey, plain);
}

async function buildMigrationChanges(
  oldKey: CryptoKey,
  newKey: CryptoKey | null
): Promise<{ changes: RowChange[]; error: string | null }> {
  try {
    const sb = supabaseBrowser();
    const [tasksRes, subsRes, habitsRes] = await Promise.all([
      sb.from("tasks").select("id,title,description,notes"),
      sb.from("subtasks").select("id,title"),
      sb.from("habits").select("id,name"),
    ]);
    if (tasksRes.error) return { changes: [], error: tasksRes.error.message };
    if (subsRes.error) return { changes: [], error: subsRes.error.message };
    if (habitsRes.error) return { changes: [], error: habitsRes.error.message };

    const changes: RowChange[] = [];

    for (const row of (tasksRes.data ?? []) as {
      id: string;
      title: string;
      description: string | null;
      notes: string | null;
    }[]) {
      const oldPatch: Record<string, string | null> = {};
      const newPatch: Record<string, string | null> = {};
      const fields: ("title" | "description" | "notes")[] = ["title", "description", "notes"];
      for (const field of fields) {
        const oldValue = row[field];
        const nextValue = await transformValue(oldValue, oldKey, newKey);
        const normalized = nextValue ?? null;
        if (normalized !== oldValue) {
          oldPatch[field] = oldValue;
          newPatch[field] = normalized;
        }
      }
      if (Object.keys(newPatch).length) {
        changes.push({ table: "tasks", id: row.id, oldPatch, newPatch });
      }
    }

    for (const row of (subsRes.data ?? []) as { id: string; title: string }[]) {
      const nextTitle = await transformValue(row.title, oldKey, newKey);
      const normalized = nextTitle ?? row.title;
      if (normalized !== row.title) {
        changes.push({
          table: "subtasks",
          id: row.id,
          oldPatch: { title: row.title },
          newPatch: { title: normalized },
        });
      }
    }

    for (const row of (habitsRes.data ?? []) as { id: string; name: string }[]) {
      const nextName = await transformValue(row.name, oldKey, newKey);
      const normalized = nextName ?? row.name;
      if (normalized !== row.name) {
        changes.push({
          table: "habits",
          id: row.id,
          oldPatch: { name: row.name },
          newPatch: { name: normalized },
        });
      }
    }

    return { changes, error: null };
  } catch (e) {
    return {
      changes: [],
      error: e instanceof Error ? e.message : "Could not decrypt stored items.",
    };
  }
}

async function restoreChanges(changes: RowChange[], count: number) {
  const sb = supabaseBrowser();
  for (let i = count - 1; i >= 0; i--) {
    const change = changes[i];
    try {
      await sb.from(change.table).update(change.oldPatch).eq("id", change.id);
    } catch {
      /* best effort rollback */
    }
  }
}

async function migrateEncryptedRecords(
  oldKey: CryptoKey,
  newKey: CryptoKey | null
): Promise<{ error: string | null; rollback: () => Promise<void> }> {
  const built = await buildMigrationChanges(oldKey, newKey);
  if (built.error) return { error: built.error, rollback: async () => {} };

  const sb = supabaseBrowser();
  let applied = 0;
  for (const change of built.changes) {
    const { error } = await sb.from(change.table).update(change.newPatch).eq("id", change.id);
    if (error) {
      await restoreChanges(built.changes, applied);
      return { error: error.message, rollback: async () => {} };
    }
    applied++;
  }

  return {
    error: null,
    rollback: async () => {
      await restoreChanges(built.changes, applied);
    },
  };
}

export type EncryptExistingResult = {
  error: string | null;
  updated: number;
  scanned: number;
};

async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  const pageSize = 500;
  try {
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await fetchPage(from, from + pageSize - 1);
      if (error) return { rows: [], error: error.message };
      const batch = (Array.isArray(data) ? data : []) as T[];
      rows.push(...batch);
      if (batch.length < pageSize) break;
    }
    return { rows, error: null };
  } catch (e) {
    return {
      rows: [],
      error: e instanceof Error ? e.message : "Could not load stored items.",
    };
  }
}

export async function encryptExistingData(): Promise<EncryptExistingResult> {
  await initE2EE();
  if (!memoryState.enabled) {
    return { error: "Enable Privacy Lock first.", updated: 0, scanned: 0 };
  }
  const key = cryptoKey;
  if (!key) {
    return {
      error: "Unlock Privacy Lock first so existing items can be encrypted.",
      updated: 0,
      scanned: 0,
    };
  }

  const sb = supabaseBrowser();
  const uid = await getUid();

  type TaskTextRow = {
    id: string;
    title: string;
    description: string | null;
    notes: string | null;
  };
  type SubtaskTextRow = { id: string; title: string };
  type HabitTextRow = { id: string; name: string };

  const [tasksRes, subsRes, habitsRes] = await Promise.all([
    fetchAllPages<TaskTextRow>((from, to) => {
      const base = sb.from("tasks").select("id,title,description,notes");
      const filtered = uid ? base.eq("user_id", uid) : base;
      return filtered.order("id", { ascending: true }).range(from, to);
    }),
    fetchAllPages<SubtaskTextRow>((from, to) => {
      const base = sb.from("subtasks").select("id,title");
      const filtered = uid ? base.eq("user_id", uid) : base;
      return filtered.order("id", { ascending: true }).range(from, to);
    }),
    fetchAllPages<HabitTextRow>((from, to) => {
      const base = sb.from("habits").select("id,name");
      const filtered = uid ? base.eq("user_id", uid) : base;
      return filtered.order("id", { ascending: true }).range(from, to);
    }),
  ]);

  const loadError = tasksRes.error ?? subsRes.error ?? habitsRes.error;
  if (loadError) return { error: loadError, updated: 0, scanned: 0 };

  const scanned = tasksRes.rows.length + subsRes.rows.length + habitsRes.rows.length;
  const changes: RowChange[] = [];

  for (const row of tasksRes.rows) {
    const oldPatch: Record<string, string | null> = {};
    const newPatch: Record<string, string | null> = {};
    const fields: ("title" | "description" | "notes")[] = ["title", "description", "notes"];
    for (const field of fields) {
      const value = row[field];
      if (value == null || value === "" || isEncryptedValue(value)) continue;
      oldPatch[field] = value;
      newPatch[field] = await encryptWithKey(key, value);
    }
    if (Object.keys(newPatch).length) {
      changes.push({ table: "tasks", id: row.id, oldPatch, newPatch });
    }
  }

  for (const row of subsRes.rows) {
    if (!row.title || isEncryptedValue(row.title)) continue;
    changes.push({
      table: "subtasks",
      id: row.id,
      oldPatch: { title: row.title },
      newPatch: { title: await encryptWithKey(key, row.title) },
    });
  }

  for (const row of habitsRes.rows) {
    if (!row.name || isEncryptedValue(row.name)) continue;
    changes.push({
      table: "habits",
      id: row.id,
      oldPatch: { name: row.name },
      newPatch: { name: await encryptWithKey(key, row.name) },
    });
  }

  let applied = 0;
  for (const change of changes) {
    const { error } = await sb.from(change.table).update(change.newPatch).eq("id", change.id);
    if (error) {
      await restoreChanges(changes, applied);
      return { error: error.message, updated: 0, scanned };
    }
    applied++;
  }

  if (changes.length) {
    clearPlainCache();
    memoryState = { ...memoryState, epoch: memoryState.epoch + 1 };
    emit();
  }

  return { error: null, updated: changes.length, scanned };
}

export function initE2EE(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    let enabled = false;
    let salt: string | null = null;
    let verifier: string | null = null;
    let uid: string | null = null;
    let metadataLoaded = false;
    let metadataExplicitlyDisabled = false;

    try {
      const sb = supabaseBrowser();
      const { data, error } = await sb.auth.getUser();
      if (!error && data.user) {
        uid = data.user.id;
        currentUid = uid;
        metadataLoaded = true;
        const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
        if (meta.e2ee_enabled === true && typeof meta.e2ee_salt === "string" && meta.e2ee_salt) {
          enabled = true;
          salt = meta.e2ee_salt;
          verifier =
            typeof meta.e2ee_verifier === "string" && meta.e2ee_verifier ? meta.e2ee_verifier : null;
        } else if (meta.e2ee_enabled === false) {
          metadataExplicitlyDisabled = true;
        }
      }
    } catch (e) {
      console.warn("[E2EE] Failed to load privacy settings:", e);
    }

    if (uid && metadataLoaded && metadataExplicitlyDisabled) {
      clearLocalMeta(uid);
      await clearPersistedDeviceKey(uid);
    }

    if (!enabled && uid && !metadataExplicitlyDisabled) {
      const local = readLocalMeta(uid);
      if (local?.enabled) {
        enabled = true;
        salt = local.salt;
        verifier = local.verifier;
      }
    }

    if (uid && enabled && salt) {
      writeLocalMeta(uid, { enabled: true, salt, verifier });
    }

    let restored: CryptoKey | null = null;
    if (uid && enabled && salt) {
      restored = await readPersistedDeviceKey(uid, salt, verifier);
    }
    if (uid) clearLegacySession(uid);

    cryptoKey = restored;
    currentVerifier = verifier;
    memoryState = {
      loaded: true,
      enabled,
      unlocked: Boolean(restored),
      salt,
      epoch: memoryState.epoch,
    };
    emit();
  })();
  return initPromise;
}

export async function enableE2EE(
  passphrase: string,
  options?: { remember?: boolean }
): Promise<string | null> {
  const validation = validatePassphrase(passphrase);
  if (validation) return validation;
  await initE2EE();
  if (memoryState.enabled) return "Privacy Lock is already enabled.";

  try {
    const saltBytes = getCryptoObj().getRandomValues(new Uint8Array(SALT_BYTES));
    const salt = bytesToBase64(saltBytes);
    const key = await deriveKey(passphrase, salt);
    const verifier = await encryptWithKey(key, VERIFIER_TEXT);

    const metaError = await updateUserMetadata({
      e2ee_enabled: true,
      e2ee_salt: salt,
      e2ee_verifier: verifier,
    });
    if (metaError) return `Could not save privacy settings: ${metaError}`;

    const uid = await getUid();
    if (uid) writeLocalMeta(uid, { enabled: true, salt, verifier });
    cryptoKey = key;
    currentVerifier = verifier;
    memoryState = {
      ...memoryState,
      loaded: true,
      enabled: true,
      unlocked: true,
      salt,
      epoch: memoryState.epoch + 1,
    };
    if (options?.remember && uid) await persistDeviceKey(uid, key, salt, verifier, passphrase);
    else await clearPersistedDeviceKey(uid);
    clearPlainCache();
    emit();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not enable Privacy Lock.";
  }
}

export async function unlockE2EE(
  passphrase: string,
  options?: { remember?: boolean }
): Promise<string | null> {
  await initE2EE();
  const salt = memoryState.salt;
  if (!memoryState.enabled || !salt) return "Privacy Lock is not enabled yet.";
  if (!passphrase) return "Enter your passphrase.";

  try {
    const key = await deriveAndVerifyKey(passphrase, salt, currentVerifier);
    if (!key) return "Incorrect passphrase.";

    const uid = await getUid();
    if (!currentVerifier) {
      const verifier = await encryptWithKey(key, VERIFIER_TEXT);
      currentVerifier = verifier;
      const metaError = await updateUserMetadata({ e2ee_verifier: verifier });
      if (!metaError && uid) {
        writeLocalMeta(uid, { enabled: true, salt, verifier });
      }
    }

    cryptoKey = key;
    memoryState = { ...memoryState, unlocked: true, epoch: memoryState.epoch + 1 };
    if (options?.remember && uid) {
      await persistDeviceKey(uid, key, salt, currentVerifier, passphrase);
    } else {
      await clearPersistedDeviceKey(uid);
    }
    emit();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not unlock Privacy Lock.";
  }
}

export async function lockE2EE(): Promise<void> {
  cryptoKey = null;
  memoryState = { ...memoryState, unlocked: false, epoch: memoryState.epoch + 1 };
  emit();
  const uid = currentUid ?? (await getUid());
  await clearPersistedDeviceKey(uid);
}

export async function changePassphrase(
  currentPassphrase: string,
  newPassphrase: string,
  options?: { remember?: boolean }
): Promise<string | null> {
  await initE2EE();
  if (!memoryState.enabled || !memoryState.salt) return "Privacy Lock is not enabled yet.";
  const validation = validatePassphrase(newPassphrase);
  if (validation) return validation;
  if (!currentPassphrase) return "Enter your current passphrase.";
  if (currentPassphrase === newPassphrase) return "Choose a different passphrase.";

  try {
    const oldKey = await deriveAndVerifyKey(
      currentPassphrase,
      memoryState.salt,
      currentVerifier
    );
    if (!oldKey) return "Current passphrase is incorrect.";

    const newSaltBytes = getCryptoObj().getRandomValues(new Uint8Array(SALT_BYTES));
    const newSalt = bytesToBase64(newSaltBytes);
    const newKey = await deriveKey(newPassphrase, newSalt);
    const newVerifier = await encryptWithKey(newKey, VERIFIER_TEXT);

    const migration = await migrateEncryptedRecords(oldKey, newKey);
    if (migration.error) {
      return `Could not re-encrypt your items: ${migration.error}`;
    }

    const metaError = await updateUserMetadata({
      e2ee_enabled: true,
      e2ee_salt: newSalt,
      e2ee_verifier: newVerifier,
    });
    if (metaError) {
      await migration.rollback();
      return `Could not save the new passphrase settings: ${metaError}`;
    }

    const uid = await getUid();
    if (uid) writeLocalMeta(uid, { enabled: true, salt: newSalt, verifier: newVerifier });
    cryptoKey = newKey;
    currentVerifier = newVerifier;
    memoryState = {
      ...memoryState,
      enabled: true,
      unlocked: true,
      salt: newSalt,
      epoch: memoryState.epoch + 1,
    };
    if (options?.remember && uid) {
      await persistDeviceKey(uid, newKey, newSalt, newVerifier, newPassphrase);
    } else {
      await clearPersistedDeviceKey(uid);
    }
    clearPlainCache();
    emit();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not change passphrase.";
  }
}

export async function disableE2EE(passphrase: string): Promise<string | null> {
  await initE2EE();
  if (!memoryState.enabled || !memoryState.salt) return "Privacy Lock is not enabled yet.";
  if (!passphrase) return "Enter your current passphrase.";

  try {
    const key = await deriveAndVerifyKey(passphrase, memoryState.salt, currentVerifier);
    if (!key) return "Passphrase is incorrect.";

    const migration = await migrateEncryptedRecords(key, null);
    if (migration.error) {
      return `Could not decrypt your items: ${migration.error}`;
    }

    const metaError = await updateUserMetadata({
      e2ee_enabled: false,
      e2ee_salt: null,
      e2ee_verifier: null,
    });
    if (metaError) {
      await migration.rollback();
      return `Could not turn off Privacy Lock: ${metaError}`;
    }

    const uid = await getUid();
    if (uid) clearLocalMeta(uid);
    cryptoKey = null;
    currentVerifier = null;
    memoryState = {
      ...memoryState,
      enabled: false,
      unlocked: false,
      salt: null,
      epoch: memoryState.epoch + 1,
    };
    await clearPersistedDeviceKey(uid);
    emit();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Could not turn off Privacy Lock.";
  }
}

export async function encryptField(value: string): Promise<string> {
  await initE2EE();
  if (cryptoKey) return encryptWithKey(cryptoKey, value);
  if (memoryState.enabled) throw new Error("Privacy Lock is locked. Unlock your passphrase first.");
  return value;
}

export async function encryptNullable(
  value: string | null | undefined
): Promise<string | null> {
  if (value == null || value === "") return null;
  await initE2EE();
  if (cryptoKey) return encryptWithKey(cryptoKey, value);
  if (memoryState.enabled) throw new Error("Privacy Lock is locked. Unlock your passphrase first.");
  return value;
}

export async function decryptField(value: string): Promise<string> {
  if (!isEncryptedValue(value)) return value;
  if (!cryptoKey) return LOCKED_PLACEHOLDER;
  try {
    return await decryptWithKey(cryptoKey, value);
  } catch {
    return LOCKED_PLACEHOLDER;
  }
}

export async function decryptNullable(
  value: string | null | undefined
): Promise<string | null> {
  if (value == null) return null;
  return decryptField(value);
}

export function useE2EE(): E2EEState {
  const [state, setState] = useState<E2EEState>(getE2EEState);
  useEffect(() => {
    const unsub = subscribeE2EE(() => setState(getE2EEState()));
    setState(getE2EEState());
    void initE2EE();
    return unsub;
  }, []);
  return state;
}
