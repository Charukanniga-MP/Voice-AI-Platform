import { ITtsProvider, TtsProviderStatus } from './types.js';
import { ElevenLabsTtsProvider } from './elevenlabs.provider.js';
import { EdgeNeuralTtsProvider } from './edge.provider.js';
import { GoogleTranslateTtsProvider } from './google.provider.js';

/**
 * Unified Text-to-Speech (TTS) Service
 * Priority: ElevenLabs (if configured) -> Free Edge Neural TTS -> Google Translate fallback.
 * Implements in-memory LRU caching to minimize upstream calls and latency.
 */
export class TtsService {
  private elevenLabsProvider: ElevenLabsTtsProvider;
  private edgeProvider: EdgeNeuralTtsProvider;
  private fallbackProvider: GoogleTranslateTtsProvider;
  private ttsCache: Map<string, Buffer> = new Map();
  private readonly maxCacheEntries = 300;

  constructor() {
    this.elevenLabsProvider = new ElevenLabsTtsProvider();
    this.edgeProvider = new EdgeNeuralTtsProvider();
    this.fallbackProvider = new GoogleTranslateTtsProvider();
  }

  public getActiveProvider(): ITtsProvider {
    if (this.elevenLabsProvider.isConfigured()) {
      return this.elevenLabsProvider;
    }
    if (this.edgeProvider.isConfigured()) {
      return this.edgeProvider;
    }
    return this.fallbackProvider;
  }

  public getStatus(): {
    activeProvider: string;
    isElevenLabsConfigured: boolean;
    elevenLabs: TtsProviderStatus;
    edgeNeural: TtsProviderStatus;
    fallback: TtsProviderStatus;
    cachedAudioCount: number;
  } {
    const active = this.getActiveProvider();
    return {
      activeProvider: active.getProviderName(),
      isElevenLabsConfigured: this.elevenLabsProvider.isConfigured(),
      elevenLabs: this.elevenLabsProvider.getStatus(),
      edgeNeural: this.edgeProvider.getStatus(),
      fallback: this.fallbackProvider.getStatus(),
      cachedAudioCount: this.ttsCache.size
    };
  }

  /**
   * Synthesize text to MP3 audio buffer
   * Priority: ElevenLabs -> Edge Neural TTS -> Google Translate TTS fallback.
   */
  public async synthesize(text: string, lang = 'en'): Promise<{
    buffer: Buffer;
    provider: string;
    cached: boolean;
  }> {
    const cleanText = text.replace(/[\r\n]+/g, ' ').trim();
    if (!cleanText) {
      throw new Error('Text parameter is required for voice synthesis.');
    }

    const activeName = this.getActiveProvider().getProviderName();
    const cacheKey = `${activeName}:${lang}:${cleanText}`;

    if (this.ttsCache.has(cacheKey)) {
      return {
        buffer: this.ttsCache.get(cacheKey)!,
        provider: activeName,
        cached: true
      };
    }

    let audioBuffer: Buffer | null = null;
    let usedProvider = 'google_tts';

    // 1. Try ElevenLabs if configured
    if (this.elevenLabsProvider.isConfigured()) {
      try {
        audioBuffer = await this.elevenLabsProvider.synthesize(cleanText, lang);
        usedProvider = 'elevenlabs';
      } catch (err: any) {
        console.warn(`[TtsService] ElevenLabs synthesis failed (${err.message}). Falling back to Edge Neural TTS.`);
        audioBuffer = null;
      }
    }

    // 2. Try Free Microsoft Edge Neural TTS
    if (!audioBuffer && this.edgeProvider.isConfigured()) {
      try {
        audioBuffer = await this.edgeProvider.synthesize(cleanText, lang);
        usedProvider = 'edge_tts';
      } catch (edgeErr: any) {
        console.warn(`[TtsService] Edge Neural TTS failed (${edgeErr.message}). Falling back to Google TTS.`);
        audioBuffer = null;
      }
    }

    // 3. Final fallback to Google Translate TTS
    if (!audioBuffer) {
      try {
        audioBuffer = await this.fallbackProvider.synthesize(cleanText, lang);
        usedProvider = 'google_tts';
      } catch (fallbackErr: any) {
        console.error('[TtsService] Secondary TTS fallback failed:', fallbackErr.message);
        throw fallbackErr;
      }
    }

    if (this.ttsCache.size >= this.maxCacheEntries) {
      const firstKey = this.ttsCache.keys().next().value;
      if (firstKey) this.ttsCache.delete(firstKey);
    }
    this.ttsCache.set(cacheKey, audioBuffer);

    return {
      buffer: audioBuffer,
      provider: usedProvider,
      cached: false
    };
  }

  public clearCache(): void {
    this.ttsCache.clear();
  }
}

export const ttsService = new TtsService();
