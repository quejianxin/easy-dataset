'use server';
import { db } from '@/lib/db/index';
import { CONNECTION_PRESETS } from '@/constant/model';

export async function getLlmProviders() {
  try {
    const list = await db.llmProviders.findMany();
    const presets = CONNECTION_PRESETS.map(({ id, name, defaultEndpoint }) => ({ id, name, apiUrl: defaultEndpoint }));
    if (list.length !== 0) {
      const missing = presets.filter(preset => !list.some(provider => provider.id === preset.id));
      const added = await Promise.all(
        missing.map(preset => db.llmProviders.upsert({ where: { id: preset.id }, update: {}, create: preset }))
      );
      return [...list, ...added];
    }

    const data = [
      ...presets,
      {
        id: 'ollama',
        name: 'Ollama',
        apiUrl: 'http://127.0.0.1:11434/api'
      },
      {
        id: 'openai',
        name: 'OpenAI',
        apiUrl: 'https://api.openai.com/v1/'
      },
      {
        id: 'siliconcloud',
        name: '硅基流动',
        apiUrl: 'https://api.siliconflow.cn/v1/'
      },
      {
        id: 'deepseek',
        name: 'DeepSeek',
        apiUrl: 'https://api.deepseek.com/v1/'
      },
      {
        id: '302ai',
        name: '302.AI',
        apiUrl: 'https://api.302.ai/v1/'
      },
      {
        id: 'zhipu',
        name: '智谱AI',
        apiUrl: 'https://open.bigmodel.cn/api/paas/v4/'
      },
      {
        id: 'Doubao',
        name: '火山引擎',
        apiUrl: 'https://ark.cn-beijing.volces.com/api/v3/'
      },
      {
        id: 'groq',
        name: 'Groq',
        apiUrl: 'https://api.groq.com/openai'
      },
      {
        id: 'grok',
        name: 'Grok',
        apiUrl: 'https://api.x.ai'
      },
      {
        id: 'openRouter',
        name: 'OpenRouter',
        apiUrl: 'https://openrouter.ai/api/v1/'
      },
      {
        id: 'alibailian',
        name: '阿里云百炼',
        apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1'
      }
    ];
    await db.llmProviders.createMany({ data });
    return data;
  } catch (error) {
    console.error('Failed to get llmProviders in database');
    throw error;
  }
}
