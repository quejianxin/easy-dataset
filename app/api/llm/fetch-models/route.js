import { NextResponse } from 'next/server';
import { buildModelHeaders, getModelListUrl } from '@/lib/util/modelConnection.mjs';

const MODEL_LIST_TIMEOUT_MS = 10_000;

export async function POST(request) {
  let config;
  let url;
  let headers;
  try {
    config = await request.json();
    url = getModelListUrl(config.endpoint, config.providerId);
    headers = buildModelHeaders(config);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  try {
    const response = await fetch(url, {
      headers,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS)
    });
    if (!response.ok) {
      const error = response.status === 401 ? 'Invalid API key' : `Failed to fetch model list (HTTP ${response.status})`;
      return NextResponse.json({ error }, { status: response.status });
    }

    const data = await response.json();
    const isOllama = config.providerId?.toLowerCase() === 'ollama';
    const models = isOllama ? data?.models : data?.data;
    const formattedModels = Array.isArray(models)
      ? models
          .map(item => (isOllama ? item?.name : item?.id))
          .filter(modelId => typeof modelId === 'string' && modelId.length > 0)
          .map(modelId => ({ modelId, modelName: modelId, providerId: config.providerId }))
      : [];
    return NextResponse.json(formattedModels);
  } catch (error) {
    console.error('获取模型列表失败:', error.name, error.cause?.code);
    return NextResponse.json({ error: 'Could not read the model list from the configured endpoint' }, { status: 502 });
  }
}
