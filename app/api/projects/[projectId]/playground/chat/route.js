import { NextResponse } from 'next/server';
import LLMClient from '@/lib/llm/core/index';
import { getProjectModelConfigById } from '@/lib/db/model-config';

export async function POST(request, { params }) {
  const { projectId } = params;
  try {
    const { model, messages, sessionId } = await request.json();
    if (!model?.id || !Array.isArray(messages) || !messages.length) {
      return NextResponse.json({ error: 'A saved model and a message list are required' }, { status: 400 });
    }
    const config = await getProjectModelConfigById(projectId, model.id);
    if (!config) return NextResponse.json({ error: 'Model configuration not found' }, { status: 404 });

    const client = new LLMClient(config);
    const history = messages.filter(message => message.role !== 'error').map(({ role, content }) => ({ role, content }));
    const { answer, cot } = await client.getResponseWithCOT(history, { sessionId });
    return NextResponse.json({ response: `<think>${cot}</think>${answer}` });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
