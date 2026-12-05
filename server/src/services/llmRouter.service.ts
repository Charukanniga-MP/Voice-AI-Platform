import OpenAI from 'openai';

export type LlmProviderName = 'groq' | 'gemini' | 'deepseek' | 'openai' | 'ollama';

export interface LlmShortReplyRequest {
  systemPrompt: string;
  userQuery: string;
  history?: Array<{ role?: string; sender?: string; content?: string; text?: string }>;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmShortReplyResult {
  text: string;
  provider: LlmProviderName;
}

const VALID_KEY = (val?: string): string => {
  const clean = (val || '').trim();
  return clean && !clean.includes('your-') && !clean.includes('replace-') ? clean : '';
};

/**
 * Shared Cost-Optimized AI Brain Router
 * Priority: Groq (llama-3.3-70b-versatile) -> Gemini (gemini-2.0-flash) -> DeepSeek -> OpenAI -> Local Ollama (qwen2.5:3b)
 * Always enforces compact output token limits (default 85 tokens) for low latency & minimal cost.
 */
export class LlmRouterService {
  private groq: OpenAI | null = null;
  private deepseek: OpenAI | null = null;
  private openai: OpenAI | null = null;
  private geminiKey: string = '';
  public isOpenAiQuotaExhausted: boolean = false;

  constructor() {
    const groqKey = VALID_KEY(process.env.GROQ_API_KEY);
    if (groqKey) {
      this.groq = new OpenAI({
        apiKey: groqKey,
        baseURL: 'https://api.groq.com/openai/v1',
        timeout: 6000,
        maxRetries: 0
      });
    }

    const deepseekKey = VALID_KEY(process.env.DEEPSEEK_API_KEY);
    if (deepseekKey) {
      this.deepseek = new OpenAI({
        apiKey: deepseekKey,
        baseURL: 'https://api.deepseek.com',
        timeout: 6000,
        maxRetries: 0
      });
    }

    const openAiKey = VALID_KEY(process.env.OPENAI_API_KEY);
    if (openAiKey) {
      this.openai = new OpenAI({
        apiKey: openAiKey,
        timeout: 4000,
        maxRetries: 0
      });
    }

    this.geminiKey = VALID_KEY(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
  }

  public hasCloudProvider(): boolean {
    return Boolean(this.groq || this.geminiKey || this.deepseek || (this.openai && !this.isOpenAiQuotaExhausted));
  }

  public async warmupOpenAiQuotaCheck(): Promise<void> {
    if (!this.openai || this.isOpenAiQuotaExhausted) return;
    try {
      await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5
      });
    } catch (err: any) {
      if (err?.code === 'insufficient_quota' || err?.status === 429 || err?.message?.includes('quota') || err?.message?.includes('credit')) {
        this.isOpenAiQuotaExhausted = true;
        console.warn('[LlmRouter] OpenAI quota exhausted; preferring free/fallback providers.');
      }
    }
  }

  public async generateShortReply(req: LlmShortReplyRequest): Promise<LlmShortReplyResult | null> {
    const maxTokens = req.maxTokens ?? 85;
    const temperature = req.temperature ?? 0.2;

    const normalizedHistory = (req.history || [])
      .slice(-4)
      .map((h) => ({
        role: (h.role || (h.sender === 'customer' ? 'user' : 'assistant')) === 'user' ? 'user' : 'assistant',
        content: (h.content || h.text || '').trim()
      }))
      .filter((h) => h.content);

    const messages: any[] = [
      { role: 'system', content: req.systemPrompt },
      ...normalizedHistory,
      { role: 'user', content: req.userQuery }
    ];

    // 1. Groq (llama-3.3-70b-versatile)
    if (this.groq) {
      try {
        const res = await this.groq.chat.completions.create({
          model: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
          messages,
          temperature,
          max_tokens: maxTokens
        });
        const txt = res.choices[0]?.message?.content?.trim();
        if (txt && txt.length > 3) {
          return { text: txt.replace(/\n+/g, ' '), provider: 'groq' };
        }
      } catch (err: any) {
        console.warn('[LlmRouter] Groq failed, falling back:', err?.message || err);
      }
    }

    // 2. Google Gemini (gemini-2.0-flash)
    if (this.geminiKey) {
      try {
        const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash';
        const contents = [
          { role: 'user', parts: [{ text: `System Instruction: ${req.systemPrompt}` }] },
          ...normalizedHistory.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.content }]
          })),
          { role: 'user', parts: [{ text: req.userQuery }] }
        ];

        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(this.geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents,
              generationConfig: { temperature, maxOutputTokens: maxTokens }
            }),
            signal: AbortSignal.timeout(7000)
          }
        );

        if (resp.ok) {
          const data: any = await resp.json();
          const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
          if (txt && txt.length > 3) {
            return { text: txt.replace(/\n+/g, ' '), provider: 'gemini' };
          }
        }
      } catch (err: any) {
        console.warn('[LlmRouter] Gemini failed, falling back:', err?.message || err);
      }
    }

    // 3. DeepSeek (deepseek-chat)
    if (this.deepseek) {
      try {
        const res = await this.deepseek.chat.completions.create({
          model: 'deepseek-chat',
          messages,
          temperature,
          max_tokens: maxTokens
        });
        const txt = res.choices[0]?.message?.content?.trim();
        if (txt && txt.length > 3) {
          return { text: txt.replace(/\n+/g, ' '), provider: 'deepseek' };
        }
      } catch (err: any) {
        console.warn('[LlmRouter] DeepSeek failed, falling back:', err?.message || err);
      }
    }

    // 4. OpenAI (gpt-4o-mini)
    if (this.openai && !this.isOpenAiQuotaExhausted) {
      try {
        const res = await this.openai.chat.completions.create({
          model: 'gpt-4o-mini',
          messages,
          temperature,
          max_tokens: maxTokens
        });
        const txt = res.choices[0]?.message?.content?.trim();
        if (txt && txt.length > 3) {
          return { text: txt.replace(/\n+/g, ' '), provider: 'openai' };
        }
      } catch (err: any) {
        if (err?.code === 'insufficient_quota' || err?.status === 429) {
          this.isOpenAiQuotaExhausted = true;
        }
      }
    }

    // 5. Local Free Ollama (qwen2.5:3b)
    const ollamaUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '');
    const ollamaModel = process.env.OLLAMA_MODEL?.trim() || 'qwen2.5:3b';
    try {
      const resp = await fetch(`${ollamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: ollamaModel,
          stream: false,
          options: { num_predict: maxTokens, temperature },
          messages
        }),
        signal: AbortSignal.timeout(4000)
      });
      if (resp.ok) {
        const data: any = await resp.json();
        const txt = data?.message?.content?.trim();
        if (txt && txt.length > 3) {
          return { text: txt.replace(/\n+/g, ' '), provider: 'ollama' };
        }
      }
    } catch {
      // Ollama not running locally
    }

    return null;
  }
}

export const llmRouter = new LlmRouterService();
