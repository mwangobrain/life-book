// TEMPORÁRIO: descobrir que campo o Gemini recusa. Apagar depois.
import { requireUser } from './auth.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

async function tentar(cfg, corpo) {
  const url = `${BASE}/${encodeURIComponent(cfg.geminiModel)}:generateContent`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.geminiApiKey },
    body: JSON.stringify(corpo),
  });
  const text = await r.text();
  return { status: r.status, corpo: text.slice(0, 500) };
}

export async function debugGemini(ctx) {
  requireUser(ctx);
  const cfg = ctx.config;
  const conteudo = [{ role: 'user', parts: [{ text: 'Olá.' }] }];
  const sistema = { parts: [{ text: 'Responde em português.' }] };
  return {
    status: 200,
    body: {
      modelo: cfg.geminiModel,
      temChave: Boolean(cfg.geminiApiKey),
      camel: await tentar(cfg, {
        systemInstruction: sistema,
        contents: conteudo,
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 },
      }),
      serpente: await tentar(cfg, {
        system_instruction: sistema,
        contents: conteudo,
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 },
      }),
      semSistema: await tentar(cfg, {
        contents: conteudo,
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 },
      }),
      semConfig: await tentar(cfg, { contents: conteudo }),
    },
  };
}
