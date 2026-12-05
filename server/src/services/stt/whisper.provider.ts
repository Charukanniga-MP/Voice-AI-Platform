import { ISttProvider, ISttStream, SttConfig, SttTranscriptEvent } from './types.js';

/**
 * Standard ITU-T G.711 mu-law byte -> 16-bit signed linear PCM lookup table
 */
const MULAW_DECODE_TABLE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const mu = ~i & 0xff;
  const sign = mu & 0x80;
  const exponent = (mu >> 4) & 0x07;
  const mantissa = mu & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  MULAW_DECODE_TABLE[i] = sign ? -sample : sample;
}

function build16kWavFrom8kMuLaw(mulawBuffer: Buffer): Buffer {
  const inSamples = mulawBuffer.length;
  const outSamples = inSamples * 2; // 8kHz -> 16kHz linear interpolation
  const dataBytes = outSamples * 2;
  const wav = Buffer.alloc(44 + dataBytes);

  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // Mono
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);

  let prev = inSamples > 0 ? MULAW_DECODE_TABLE[mulawBuffer[0]] : 0;
  for (let i = 0; i < inSamples; i++) {
    const cur = MULAW_DECODE_TABLE[mulawBuffer[i]];
    const mid = Math.round((prev + cur) / 2);
    const offset = 44 + i * 4;
    wav.writeInt16LE(prev, offset);
    wav.writeInt16LE(mid, offset + 2);
    prev = cur;
  }
  return wav;
}

function computeMuLawRms(mulawBuffer: Buffer): number {
  if (!mulawBuffer.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < mulawBuffer.length; i++) {
    const sample = MULAW_DECODE_TABLE[mulawBuffer[i]] / 32768.0;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / mulawBuffer.length);
}

/**
 * Whisper Speech-to-Text Provider
 * Chain: Groq whisper-large-v3 -> Local kaira-stt (faster-whisper CPU INT8) -> OpenAI whisper-1.
 */
export class WhisperSttProvider implements ISttProvider {
  public getProviderName(): string {
    return 'whisper';
  }

  private get groqKey(): string {
    return process.env.GROQ_API_KEY?.trim() || '';
  }

  private get openAiKey(): string {
    const key = process.env.OPENAI_API_KEY?.trim() || '';
    return key && !key.includes('your-') && !key.includes('replace-') ? key : '';
  }

  private get kairaSttUrl(): string {
    return (process.env.KAIRA_STT_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
  }

  public isConfigured(): boolean {
    return Boolean(this.groqKey || this.openAiKey || process.env.KAIRA_STT_URL);
  }

  public getSupportedLanguages(): string[] {
    return ['ta', 'en', 'hi', 'te', 'ml', 'kn'];
  }

  private normalizeLanguage(lang: string): string {
    const clean = (lang || 'auto').toLowerCase().trim();
    if (!clean || clean === 'auto') return 'auto';
    if (clean.startsWith('en')) return 'en';
    if (clean.startsWith('ta')) return 'ta';
    if (clean.startsWith('hi')) return 'hi';
    if (clean.startsWith('te')) return 'te';
    if (clean.startsWith('ml')) return 'ml';
    if (clean.startsWith('kn')) return 'kn';
    return clean.slice(0, 2);
  }

  public async transcribeWav(
    wavBuffer: Buffer,
    language = 'auto'
  ): Promise<{ text: string; language: string; provider: string } | null> {
    const langHint = this.normalizeLanguage(language);

    // 1. Groq whisper-large-v3 (fastest free-tier cloud Whisper)
    if (this.groqKey) {
      const res = await this.callOpenAiCompatibleWhisper(
        'https://api.groq.com/openai/v1/audio/transcriptions',
        this.groqKey,
        'whisper-large-v3',
        wavBuffer,
        langHint,
        'groq-whisper'
      );
      if (res) return res;
    }

    // 2. Local kaira-stt standalone microservice (faster-whisper CPU INT8)
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' }), 'utterance.wav');
      form.append('language', langHint);
      const resp = await fetch(`${this.kairaSttUrl}/transcribe`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(15000)
      });
      if (resp.ok) {
        const json = (await resp.json()) as { text?: string; detected_language?: string };
        return {
          text: (json.text || '').trim(),
          language: this.normalizeLanguage(json.detected_language || langHint),
          provider: 'kaira-stt'
        };
      }
    } catch {
      // Local kaira-stt server not running; continue to OpenAI fallback if configured
    }

    // 3. OpenAI whisper-1 fallback
    if (this.openAiKey) {
      return this.callOpenAiCompatibleWhisper(
        'https://api.openai.com/v1/audio/transcriptions',
        this.openAiKey,
        'whisper-1',
        wavBuffer,
        langHint,
        'openai-whisper'
      );
    }

    return null;
  }

  private async callOpenAiCompatibleWhisper(
    endpoint: string,
    apiKey: string,
    model: string,
    wavBuffer: Buffer,
    langHint: string,
    providerLabel: string
  ): Promise<{ text: string; language: string; provider: string } | null> {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(wavBuffer)], { type: 'audio/wav' }), 'utterance.wav');
      form.append('model', model);
      form.append('response_format', 'verbose_json');
      if (langHint !== 'auto') form.append('language', langHint);

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: AbortSignal.timeout(15000)
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as { text?: string; language?: string };
      return {
        text: (json.text || '').trim(),
        language: this.normalizeLanguage(json.language || langHint),
        provider: providerLabel
      };
    } catch {
      return null;
    }
  }

  public async createStream(config: SttConfig): Promise<ISttStream> {
    const transcriptCallbacks: Array<(event: SttTranscriptEvent) => void> = [];
    const errorCallbacks: Array<(err: any) => void> = [];
    const closeCallbacks: Array<() => void> = [];

    const SPEECH_RMS_THRESHOLD = 0.025;
    const SILENCE_FLUSH_MS = config.endpointingMs || 650;
    const MIN_SPEECH_BYTES = 3200; // ~400ms at 8kHz mu-law
    const MAX_UTTERANCE_BYTES = 8000 * 7; // 7s max buffer

    let speechChunks: Buffer[] = [];
    let isSpeaking = false;
    let lastSpeechAt = 0;
    let totalBytes = 0;
    let isFlushing = false;
    let closed = false;

    const flushUtterance = async () => {
      if (isFlushing || speechChunks.length === 0 || totalBytes < MIN_SPEECH_BYTES) {
        speechChunks = [];
        totalBytes = 0;
        isSpeaking = false;
        return;
      }

      isFlushing = true;
      const audioBuf = Buffer.concat(speechChunks);
      speechChunks = [];
      totalBytes = 0;
      isSpeaking = false;

      const t0 = Date.now();
      try {
        const wav = build16kWavFrom8kMuLaw(audioBuf);
        const result = await this.transcribeWav(wav, config.language);
        if (result && result.text) {
          const event: SttTranscriptEvent = {
            text: result.text,
            isFinal: true,
            isSpeechFinal: true,
            confidence: 0.92,
            language: result.language,
            latencyMs: Date.now() - t0
          };
          for (const cb of transcriptCallbacks) cb(event);
        }
      } catch (err) {
        for (const cb of errorCallbacks) cb(err);
      } finally {
        isFlushing = false;
      }
    };

    const self = this;
    return {
      write(audioChunk: Buffer) {
        if (closed || !audioChunk?.length) return;
        const rms = computeMuLawRms(audioChunk);
        const now = Date.now();

        if (rms >= SPEECH_RMS_THRESHOLD) {
          isSpeaking = true;
          lastSpeechAt = now;
          speechChunks.push(audioChunk);
          totalBytes += audioChunk.length;
          if (totalBytes >= MAX_UTTERANCE_BYTES) {
            void flushUtterance();
          }
        } else if (isSpeaking) {
          speechChunks.push(audioChunk);
          totalBytes += audioChunk.length;
          if (now - lastSpeechAt >= SILENCE_FLUSH_MS) {
            void flushUtterance();
          }
        }
      },
      finish() {
        if (closed) return;
        closed = true;
        void flushUtterance().finally(() => {
          for (const cb of closeCallbacks) cb();
        });
      },
      onTranscript(cb) {
        transcriptCallbacks.push(cb);
      },
      onError(cb) {
        errorCallbacks.push(cb);
      },
      onClose(cb) {
        closeCallbacks.push(cb);
      }
    };
  }
}
