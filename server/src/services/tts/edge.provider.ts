import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { ITtsProvider, TtsProviderStatus } from './types.js';

export type EdgeVoiceGender = 'HER' | 'HE';

const EDGE_VOICE_MAP: Record<string, Record<EdgeVoiceGender, string>> = {
  ta: { HER: 'ta-IN-PallaviNeural', HE: 'ta-IN-ValluvarNeural' },
  tanglish: { HER: 'en-IN-NeerjaNeural', HE: 'en-IN-PrabhatNeural' },
  en: { HER: 'en-IN-NeerjaNeural', HE: 'en-IN-PrabhatNeural' },
  hi: { HER: 'hi-IN-SwaraNeural', HE: 'hi-IN-MadhurNeural' },
  te: { HER: 'te-IN-ShrutiNeural', HE: 'te-IN-MohanNeural' },
  ml: { HER: 'ml-IN-SobhanaNeural', HE: 'ml-IN-MidhunNeural' },
  kn: { HER: 'kn-IN-SapnaNeural', HE: 'kn-IN-GaganNeural' },
  bn: { HER: 'bn-IN-TanishaaNeural', HE: 'bn-IN-BashkarNeural' },
  mr: { HER: 'mr-IN-AarohiNeural', HE: 'mr-IN-ManoharNeural' },
  gu: { HER: 'gu-IN-DhwaniNeural', HE: 'gu-IN-NiranjanNeural' },
  es: { HER: 'es-ES-ElviraNeural', HE: 'es-ES-AlvaroNeural' },
  fr: { HER: 'fr-FR-DeniseNeural', HE: 'fr-FR-HenriNeural' },
  de: { HER: 'de-DE-KatjaNeural', HE: 'de-DE-ConradNeural' },
  ja: { HER: 'ja-JP-NanamiNeural', HE: 'ja-JP-KeitaNeural' },
  ko: { HER: 'ko-KR-SunHiNeural', HE: 'ko-KR-InJoonNeural' },
  zh: { HER: 'zh-CN-XiaoxiaoNeural', HE: 'zh-CN-YunxiNeural' },
  ar: { HER: 'ar-SA-ZariyahNeural', HE: 'ar-SA-HamedNeural' },
  ru: { HER: 'ru-RU-SvetlanaNeural', HE: 'ru-RU-DmitryNeural' }
};

/**
 * Free Microsoft Edge Neural Text-to-Speech Provider (msedge-tts)
 * Delivers natural Indian & multilingual neural voices with zero API key cost.
 */
export class EdgeNeuralTtsProvider implements ITtsProvider {
  public readonly name = 'edge_tts';
  public readonly displayName = 'Microsoft Edge Neural Voices (Free)';

  private get defaultGender(): EdgeVoiceGender {
    return (process.env.EDGE_TTS_VOICE_GENDER || 'HER').toUpperCase() === 'HE' ? 'HE' : 'HER';
  }

  public getProviderName(): string {
    return this.name;
  }

  public getDisplayName(): string {
    return this.displayName;
  }

  public isConfigured(): boolean {
    return process.env.DISABLE_EDGE_TTS !== 'true';
  }

  public resolveVoiceName(lang = 'en', gender: EdgeVoiceGender = this.defaultGender): string {
    const raw = (lang || 'en').toLowerCase().trim();
    const clean = raw === 'tanglish' ? 'tanglish' : raw.slice(0, 2);
    const profile = EDGE_VOICE_MAP[clean] || EDGE_VOICE_MAP.en;
    return profile[gender];
  }

  public getStatus(): TtsProviderStatus {
    const configured = this.isConfigured();
    return {
      provider: this.name,
      displayName: this.displayName,
      configured,
      model: 'msedge-neural',
      voiceId: this.resolveVoiceName('en'),
      supportedLanguages: Object.keys(EDGE_VOICE_MAP),
      message: configured
        ? 'Free Edge Neural TTS is active across Indian & global languages.'
        : 'Edge Neural TTS disabled by DISABLE_EDGE_TTS=true.'
    };
  }

  public async synthesize(text: string, lang = 'en'): Promise<Buffer> {
    const cleanText = text
      .replace(/[\r\n]+/g, ' ')
      .replace(/&/g, ' and ')
      .replace(/[<>]/g, ' ')
      .replace(/₹/g, ' rupees ')
      .trim();

    if (!cleanText) {
      throw new Error('Empty text cannot be synthesized.');
    }

    const voiceName = this.resolveVoiceName(lang);
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 25000 });

    try {
      await tts.setMetadata(voiceName, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(cleanText);
      const chunks: Buffer[] = [];

      await new Promise<void>((resolve, reject) => {
        audioStream.on('data', (chunk: Buffer) => chunks.push(chunk));
        audioStream.on('end', () => resolve());
        audioStream.on('error', (err: Error) => reject(err));
      });

      const audioBuffer = Buffer.concat(chunks);
      if (!audioBuffer.length) {
        throw new Error('Edge Neural TTS returned empty audio stream.');
      }
      return audioBuffer;
    } finally {
      try {
        tts.close();
      } catch {
        // ignore close errors
      }
    }
  }
}
