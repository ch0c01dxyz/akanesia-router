// Conversation-stable session identity for Command Code.
//
// Provider API (/provider/v1/chat/completions, /responses, /messages) requires
// a per-conversation `CommandCode-Session-Id` header from 2026-12-23 UTC
// (missing header → 400 session_id_required, per OmniRoute fe19141350). The
// CLI fallback sends the same id as `x-session-id`. Derivation, adapted from
// OmniRoute's commandCode/sessionId.ts:
//   1. explicit client session (prompt_cache_key, native CommandCode-Session-Id
//      header, shared session header/body fields, Claude Code metadata) —
//      reused as-is when already a UUID, hashed into UUID shape otherwise;
//   2. otherwise the conversation-stable prefix (system text + first user
//      turn), unchanged while later turns are appended;
//   3. a random UUID only when there is nothing to key on.
// Hashed ids are salted with the tenant key (connection id, else API key) so
// two connections sending the same opening never share an upstream session.
// The raw client session and tenant key only feed the hash — never logged,
// never sent upstream unhashed (a client UUID is the one exception).

import { createHash, randomUUID } from "node:crypto";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH_NAMESPACE = "akanesia:commandcode:";
const MAX_CLIENT_SESSION_LENGTH = 256;
const SESSION_HEADER_KEYS = [
  "commandcode-session-id",
  "x-session-id",
  "session-id",
  "session_id",
  "x-claude-code-session-id",
];

function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Shape a sha256 digest as an RFC 4122 v4 UUID (version + variant bits set). */
function toV4Uuid(digest) {
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hashedId(kind, tenantKey, value) {
  return toV4Uuid(
    createHash("sha256")
      .update(`${HASH_NAMESPACE}${kind}\0`)
      .update(String(tenantKey || ""))
      .update("\0")
      .update(value)
      .digest()
  );
}

function sessionValue(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CLIENT_SESSION_LENGTH) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  return trimmed;
}

function claudeCodeSession(userId) {
  if (typeof userId !== "string" || !userId) return undefined;
  const m = userId.match(/_session_([a-f0-9-]+)$/i);
  if (m) return sessionValue(m[1]);
  if (userId[0] === "{") {
    try {
      return sessionValue(JSON.parse(userId)?.session_id);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function explicitClientSession(body, clientHeaders) {
  const input = isRecord(body) ? body : undefined;
  const cacheKey = sessionValue(input?.prompt_cache_key);
  if (cacheKey) return cacheKey;
  if (isRecord(clientHeaders)) {
    const byLower = {};
    for (const [key, value] of Object.entries(clientHeaders)) {
      byLower[key.toLowerCase()] = value;
    }
    for (const key of SESSION_HEADER_KEYS) {
      const v = sessionValue(byLower[key]);
      if (v) return v;
    }
  }
  return (
    sessionValue(input?.session_id) ||
    sessionValue(input?.conversation_id) ||
    claudeCodeSession(input?.metadata?.user_id)
  );
}

function extractMessageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (part) =>
        isRecord(part) &&
        (part.type === "text" || part.type === "input_text") &&
        typeof part.text === "string"
    )
    .map((part) => part.text)
    .join("\n");
}

function systemTextParts(entries) {
  const parts = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    if (entry.role !== "system" && entry.role !== "developer") continue;
    const text = extractMessageText(entry.content);
    if (text) parts.push(text);
  }
  return parts;
}

/**
 * Normalize a provider-path request body (Chat, Messages, or Responses) into
 * the `{ system, messages }` shape the prefix hash consumes.
 */
export function providerConversationParams(body) {
  if (!isRecord(body)) return { messages: [] };
  if (Array.isArray(body.messages)) {
    const parts = systemTextParts(body.messages);
    const systemText = extractMessageText(body.system);
    if (systemText) parts.push(systemText);
    const system = parts.join("\n\n");
    return system ? { system, messages: body.messages } : { messages: body.messages };
  }
  if (body.input !== undefined) {
    const parts = [];
    if (typeof body.instructions === "string" && body.instructions) {
      parts.push(body.instructions);
    }
    let messages = [];
    if (typeof body.input === "string") {
      messages = [{ role: "user", content: body.input }];
    } else if (Array.isArray(body.input)) {
      const items = body.input.filter(isRecord);
      parts.push(...systemTextParts(items));
      messages = items.map((item) => ({ role: item.role, content: item.content }));
    }
    const system = parts.join("\n\n");
    return system ? { system, messages } : { messages };
  }
  return { messages: [] };
}

/** System text + first user turn; null when both are empty. */
function conversationPrefix(params) {
  const system = typeof params?.system === "string" ? params.system : "";
  const messages = Array.isArray(params?.messages) ? params.messages : [];
  const firstUser = messages.find((m) => isRecord(m) && m.role === "user");
  const firstUserContent = firstUser ? JSON.stringify(firstUser.content ?? "") : "";
  if (!system && !firstUserContent) return null;
  return `${system}\0${firstUserContent}`;
}

/**
 * The per-conversation session id for Command Code.
 * Same conversation + same tenant ⇒ same id; anything else ⇒ a different id.
 */
export function commandCodeSessionId({ body, params, clientHeaders, tenantKey } = {}) {
  const client = explicitClientSession(body, clientHeaders);
  if (client) {
    if (UUID_RE.test(client)) return client.toLowerCase();
    return hashedId("client", tenantKey, client);
  }
  const prefix = conversationPrefix(params ?? providerConversationParams(body));
  if (prefix === null) return randomUUID();
  return hashedId("prefix", tenantKey, prefix);
}
