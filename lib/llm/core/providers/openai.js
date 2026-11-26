import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { randomUUID } from 'node:crypto';
import BaseClient from './base.js';
import {
  isCCSwitchEndpoint,
  isOpenCodeGoEndpoint,
  MODEL_USER_AGENT,
  OPENCODE_SESSION_HEADER,
  parseCustomHeaders,
  parseExtraBody,
  isLocalModelEndpoint
} from '../../../util/modelConnection.mjs';

function isOfficialOpenAIEndpoint(endpoint = '') {
  const normalizedEndpoint = String(endpoint || '')
    .trim()
    .toLowerCase();

  if (!normalizedEndpoint) {
    return false;
  }

  try {
    const { hostname } = new URL(normalizedEndpoint);
    return hostname === 'api.openai.com' || hostname.endsWith('.openai.com');
  } catch {
    return normalizedEndpoint.includes('api.openai.com');
  }
}

function getCompatibleProviderName(provider = '') {
  return (
    String(provider || 'openai-compatible')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-') || 'openai-compatible'
  );
}

class OpenAIClient extends BaseClient {
  constructor(config) {
    super(config);
    const isGo = isOpenCodeGoEndpoint(this.endpoint);
    const shouldSendSession = isGo || isCCSwitchEndpoint(this.endpoint, this.provider);
    const customHeaders = parseCustomHeaders(config.customHeaders);
    const extraBody = parseExtraBody(config.extraBody);
    this.sendReasoningFlags = !shouldSendSession && !isLocalModelEndpoint(this.endpoint);
    this.getRequestHeaders = ({ sessionId }) => ({
      ...customHeaders,
      ...(shouldSendSession && {
        [OPENCODE_SESSION_HEADER]:
          typeof sessionId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(sessionId) ? sessionId : randomUUID()
      })
    });
    if (shouldSendSession || Object.keys(customHeaders).length || Object.keys(extraBody).length) {
      this.requestFetch = (url, init) => {
        const headers = new Headers(init.headers);
        if (isGo) headers.set('user-agent', MODEL_USER_AGENT);
        const body = Object.keys(extraBody).length ? JSON.stringify({ ...JSON.parse(init.body), ...extraBody }) : init.body;
        return fetch(url, { ...init, body, headers, redirect: 'error' });
      };
    }

    const settings = { baseURL: this.endpoint, apiKey: this.apiKey, fetch: this.requestFetch };
    this.openai = isOfficialOpenAIEndpoint(this.endpoint)
      ? createOpenAI(settings)
      : createOpenAICompatible({ ...settings, name: getCompatibleProviderName(this.provider) });
  }

  formatStreamApiMessages(messages) {
    return messages;
  }

  _getModel() {
    return this.openai(this.model);
  }
}

export default OpenAIClient;
