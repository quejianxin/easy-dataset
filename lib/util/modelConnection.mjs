export const OPENCODE_GO_ID = 'opencode-go';
export const CC_SWITCH_ID = 'cc-switch';
export const OPENCODE_GO_BASE = 'https://opencode.ai/inference/go';
export const CC_SWITCH_BASE = 'http://127.0.0.1:15721/v1';
export const OPENCODE_SESSION_HEADER = 'x-opencode-session';
export const MODEL_USER_AGENT = 'easy-dataset';

const LOOPBACK_HOSTS = new Set(['localhost', '[::1]', 'host.docker.internal']);
const NON_OPENAI_PROVIDERS = new Set(['ollama', 'zhipu', 'openrouter', 'alibailian', 'minimax']);
const RESERVED_HEADERS = new Set([
  'authorization', 'proxy-authorization', 'cookie', 'host', 'origin', 'referer', 'content-type', 'content-length',
  'content-encoding', 'accept-encoding', 'connection', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade',
  'forwarded', 'expect', 'via', 'x-api-key', 'api-key', 'x-auth-token', 'x-http-method-override', 'x-method-override',
  'x-http-method'
]);
const RESERVED_BODY_KEYS = new Set(['model', 'messages', 'stream']);
const RESERVED_OBJECT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const CREDENTIAL_NAME = /(?:^|[-_])(?:api[-_]?key|(?:access|refresh|auth|bearer|session)[-_]?token|private[-_]?key|secret|authorization|cookie|password|credentials?)(?:$|[-_])/;
const PRIVATE_IPV4 = /^(?:10(?:\.\d{1,3}){3}|(?:172\.(?:1[6-9]|2\d|3[01])|192\.168)(?:\.\d{1,3}){2})$/;
const MAX_OPTIONS_LENGTH = 16_384;
const MAX_BODY_DEPTH = 32;

function parseEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function isOpenCodeGoEndpoint(endpoint) {
  const url = parseEndpoint(endpoint);
  return url?.origin === 'https://opencode.ai' && /^\/(?:inference|zen)\/go(?:\/|$)/.test(url.pathname);
}

export function isLocalModelEndpoint(endpoint) {
  const url = parseEndpoint(endpoint);
  return Boolean(url && (LOOPBACK_HOSTS.has(url.hostname) || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)));
}

export function isCCSwitchEndpoint(endpoint, providerId) {
  const url = parseEndpoint(endpoint);
  if (!url) return false;
  if (providerId?.toLowerCase() === CC_SWITCH_ID) {
    return isLocalModelEndpoint(endpoint) || PRIVATE_IPV4.test(url.hostname);
  }
  return isLocalModelEndpoint(endpoint) && url.port === new URL(CC_SWITCH_BASE).port;
}

export function requiresModelApiKey(model) {
  return model.providerId?.toLowerCase() !== 'ollama' &&
    !isLocalModelEndpoint(model.endpoint) && !isCCSwitchEndpoint(model.endpoint, model.providerId);
}

export function isModelConfigured(model) {
  return Boolean(
    model?.endpoint?.trim() &&
      (model.modelId?.trim() || model.modelName?.trim()) &&
      (!requiresModelApiKey(model) || model.apiKey?.trim())
  );
}

export function supportsCustomRequestOptions(model) {
  const provider = model.providerId?.toLowerCase();
  return !NON_OPENAI_PROVIDERS.has(provider) &&
    !(provider === 'custom' && parseEndpoint(model.endpoint)?.hostname === 'open.bigmodel.cn');
}

export function normalizeModelEndpoint(endpoint = '', providerId) {
  const value = String(endpoint ?? '').trim();
  const base = value.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (isOpenCodeGoEndpoint(base) && /^\/(?:inference|zen)\/go(?:\/openai)?(?:\/v1)?$/.test(new URL(base).pathname)) {
    return `${OPENCODE_GO_BASE}/openai/v1`;
  }
  if (providerId?.toLowerCase() === 'ollama') {
    return base.replace(/\/v1$/, '/api');
  }
  return base;
}

export function getModelListUrl(endpoint, providerId) {
  const base = normalizeModelEndpoint(endpoint);
  const url = parseEndpoint(base);
  if (!url) throw new TypeError('API endpoint must be an HTTP or HTTPS URL without credentials');
  if (isOpenCodeGoEndpoint(base)) return new URL(`${OPENCODE_GO_BASE}/v1/models`);

  const path = url.pathname.replace(/\/+$/, '');
  if (providerId?.toLowerCase() === 'ollama') {
    const ollamaPath = path.replace(/\/v\d+$/, '');
    url.pathname = ollamaPath.endsWith('/api') ? `${ollamaPath}/tags` : `${ollamaPath}/api/tags`;
  } else {
    url.pathname = `${path}/models`;
  }
  return url;
}

function parseJsonObject(value, label) {
  let object;
  try {
    if (value == null || value === '') return {};
    if (typeof value !== 'string' || value.length > MAX_OPTIONS_LENGTH) throw new TypeError();
    object = JSON.parse(value.trim() || '{}');
  } catch {
    throw new TypeError(`${label} must be a valid JSON object (max ${MAX_OPTIONS_LENGTH} characters)`);
  }
  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    throw new TypeError(`${label} must be a JSON object`);
  }
  return object;
}

function isCredentialName(name) {
  const key = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  return key === 'token' || CREDENTIAL_NAME.test(key);
}

export function parseCustomHeaders(value) {
  const input = parseJsonObject(value, 'Custom headers');
  const entries = Object.entries(input).map(([name, headerValue]) => {
    const key = name.toLowerCase();
    if (RESERVED_HEADERS.has(key) || isCredentialName(name) || /^(?:proxy-|sec-|x-forwarded-)/.test(key)) {
      throw new TypeError('Custom headers cannot override transport or authentication headers managed by the app');
    }
    if (typeof headerValue !== 'string' || /[\x00-\x1f\x7f]/.test(headerValue)) {
      throw new TypeError('Custom header values must be strings without control characters');
    }
    try {
      return [...new Headers([[key, headerValue]])][0];
    } catch {
      throw new TypeError('Custom headers contain an invalid name or value');
    }
  });
  if (new Set(entries.map(([name]) => name)).size !== entries.length) {
    throw new TypeError('Custom header names must be unique');
  }
  return Object.fromEntries(entries);
}

function validateBodyValue(value, depth = 0) {
  if (depth > MAX_BODY_DEPTH) throw new TypeError(`Extra request body exceeds ${MAX_BODY_DEPTH} levels`);
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Extra request body numbers must be finite');
  if (value === null || typeof value !== 'object') return;
  for (const [name, child] of Object.entries(value)) {
    if (RESERVED_OBJECT_KEYS.has(name) || isCredentialName(name)) {
      throw new TypeError('Extra request body cannot contain authentication or reserved fields');
    }
    validateBodyValue(child, depth + 1);
  }
}

export function parseExtraBody(value) {
  const body = parseJsonObject(value, 'Extra request body');
  if (Object.keys(body).some(key => RESERVED_BODY_KEYS.has(key))) {
    throw new TypeError('Extra request body cannot override model, messages or stream');
  }
  validateBodyValue(body);
  return body;
}

export function buildModelHeaders({ apiKey, endpoint, customHeaders }) {
  return {
    ...parseCustomHeaders(customHeaders),
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
    ...(isOpenCodeGoEndpoint(endpoint) ? { 'user-agent': MODEL_USER_AGENT } : {})
  };
}
