import { WebSocketServer, WebSocket } from 'ws';
import http from 'http';
import https from 'https';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { prisma } from '../db.js';
import { conversationalIntelligenceService } from './conversationalIntelligence.service.js';
import { translationService } from './translation.js';
import { normalizeLangCode } from '../utils/tanglish.js';
import { ElevenLabsTtsProvider } from './tts/elevenlabs.provider.js';
import { EdgeNeuralTtsProvider } from './tts/edge.provider.js';
import { GoogleTranslateTtsProvider } from './tts/google.provider.js';
import { DeepgramSttProvider } from './stt/deepgram.provider.js';
import { WhisperSttProvider } from './stt/whisper.provider.js';
import { ISttStream } from './stt/types.js';

const execFileAsync = promisify(execFile);
const elevenLabsTtsProvider = new ElevenLabsTtsProvider();
const edgeTtsProvider = new EdgeNeuralTtsProvider();
const googleTtsProvider = new GoogleTranslateTtsProvider();
const whisperSttProvider = new WhisperSttProvider();

async function convertAudioToMuLaw8k(audioBuffer: Buffer): Promise<Buffer | null> {
  const tmpIn = path.join(os.tmpdir(), `kaira_tts_${Date.now()}_${Math.random().toString(36).slice(2)}.mp3`);
  const tmpOut = path.join(os.tmpdir(), `kaira_tts_${Date.now()}_${Math.random().toString(36).slice(2)}.ulaw`);
  try {
    fs.writeFileSync(tmpIn, audioBuffer);
    const pythonCandidates = [
      path.resolve(process.cwd(), '..', '..', 'kaira-stt', '.venv', 'Scripts', 'python.exe'),
      path.resolve(process.cwd(), '..', 'kaira-stt', '.venv', 'Scripts', 'python.exe'),
      process.platform === 'win32' ? 'python' : 'python3'
    ];
    const pyBin = pythonCandidates.find(p => p === 'python' || p === 'python3' || fs.existsSync(p)) || 'python';
    const pyCode = [
      'import sys, av, numpy as np',
      'chunks=[]',
      'with av.open(sys.argv[1]) as c:',
      '  r=av.AudioResampler(format="s16", layout="mono", rate=8000)',
      '  for f in c.decode(audio=0):',
      '    rf=r.resample(f)',
      '    if rf:',
      '      for item in (rf if isinstance(rf,list) else [rf]): chunks.append(item.to_ndarray().reshape(-1).astype(np.int16))',
      'pcm=np.concatenate(chunks) if chunks else np.zeros(0,dtype=np.int16)',
      's=pcm.astype(np.int32); sign=np.where(s<0,0x80,0); mag=np.minimum(np.abs(s),32635)+0x84',
      'exp=np.zeros_like(mag)',
      'for e in range(7,0,-1): exp=np.where((exp==0)&(mag>=(1<<(e+7))),e,exp)',
      'man=(mag>>(exp+3))&0x0F; ulaw=(~(sign|(exp<<4)|man))&0xFF',
      'open(sys.argv[2],"wb").write(ulaw.astype(np.uint8).tobytes())'
    ].join('\n');
    await execFileAsync(pyBin, ['-c', pyCode, tmpIn, tmpOut], { timeout: 10000 });
    return fs.existsSync(tmpOut) ? fs.readFileSync(tmpOut) : null;
  } catch {
    return null;
  } finally {
    try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch { }
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch { }
  }
}

export interface ActiveMediaStreamSession {
  streamSid: string;
  streamProvider: 'twilio' | 'plivo' | 'exotel';
  callSid: string;
  callId: string;
  language: string;
  customerName: string;
  customerPhone?: string;
  customerId?: string;
  agentId?: string;
  aiAutonomous: boolean;
  ws: WebSocket;
  deepgramWs?: WebSocket;
  whisperStream?: ISttStream;
  isAiSpeaking: boolean;
  currentPlaybackCancel: boolean;
  recordedCustomerChunks: Buffer[];
  recordedAiChunks: Buffer[];
  callStartTime: number;
  lastCustomerInterim: string;
  activeTurnId: number;
}

/**
 * Standard G.711 mu-law 8000Hz WAV Header Generator (44 bytes)
 * Audio Format 7 = WAVE_FORMAT_MULAW
 */
function createMuLawWavHeader(dataLength: number, sampleRate: number = 8000, channels: number = 1): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataLength, 4);
  header.write('WAVE', 8);

  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);               // Subchunk1Size
  header.writeUInt16LE(7, 20);                // AudioFormat 7 = mu-law
  header.writeUInt16LE(channels, 22);         // NumChannels (1 = mono)
  header.writeUInt32LE(sampleRate, 24);       // SampleRate (8000 Hz)
  header.writeUInt32LE(sampleRate * channels, 28); // ByteRate (8000 bytes/sec)
  header.writeUInt16LE(channels, 32);         // BlockAlign
  header.writeUInt16LE(8, 34);                // BitsPerSample (8 bits for mu-law)

  header.write('data', 36);
  header.writeUInt32LE(dataLength, 40);
  return header;
}

/**
 * Convert 16-bit Linear PCM sample to 8-bit G.711 mu-law
 */
function linearToMuLawSample(pcmSample: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;

  let sign = (pcmSample >> 8) & 0x80;
  if (sign !== 0) pcmSample = -pcmSample;
  if (pcmSample > CLIP) pcmSample = CLIP;
  pcmSample = pcmSample + BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (pcmSample & expMask) === 0 && exponent > 0; expMask >>= 1) {
    exponent--;
  }

  const mantissa = (pcmSample >> (exponent + 3)) & 0x0F;
  const muLawByte = ~(sign | (exponent << 4) | mantissa);
  return muLawByte & 0xFF;
}

/**
 * Convert 8-bit G.711 mu-law sample to 16-bit Linear PCM sample
 */
function muLawToLinearSample(muLawByte: number): number {
  const BIAS = 0x84;
  muLawByte = ~muLawByte;
  const sign = muLawByte & 0x80;
  const exponent = (muLawByte >> 4) & 0x07;
  const mantissa = muLawByte & 0x0F;
  let sample = ((mantissa << 3) + BIAS) << exponent;
  sample -= BIAS;
  return sign ? -sample : sample;
}

/**
 * Mix customer mu-law buffer and AI mu-law buffer together for dual-voice recording
 */
function mixMuLawBuffers(customerBuf: Buffer, aiBuf: Buffer): Buffer {
  const maxLen = Math.max(customerBuf.length, aiBuf.length);
  const mixed = Buffer.alloc(maxLen);

  for (let i = 0; i < maxLen; i++) {
    const custSample = i < customerBuf.length ? muLawToLinearSample(customerBuf[i]) : 0;
    const aiSample = i < aiBuf.length ? muLawToLinearSample(aiBuf[i]) : 0;
    const mixedPcm = Math.max(-32768, Math.min(32767, custSample + aiSample));
    mixed[i] = linearToMuLawSample(mixedPcm);
  }
  return mixed;
}

export class TelephonyMediaStreamService {
  private static instance: TelephonyMediaStreamService;
  private wss: WebSocketServer | null = null;
  private sessions = new Map<string, ActiveMediaStreamSession>();
  private io: any = null;

  private constructor() { }

  public static getInstance(): TelephonyMediaStreamService {
    if (!TelephonyMediaStreamService.instance) {
      TelephonyMediaStreamService.instance = new TelephonyMediaStreamService();
    }
    return TelephonyMediaStreamService.instance;
  }

  public setSocketServer(io: any): void {
    this.io = io;
  }

  /**
   * Attach Twilio Media Stream WebSocket Server to HTTP server upgrade lifecycle
   */
  public attachMediaStreamServer(server: http.Server | https.Server, io?: any): void {
    if (this.wss) return;
    if (io) this.io = io;

    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      const pathname = request.url?.split('?')[0] || '';
      if (
        pathname === '/media-stream' ||
        pathname === '/api/telephony/media-stream' ||
        pathname === '/plivo-stream' ||
        pathname === '/api/telephony/plivo/stream'
      ) {
        this.wss!.handleUpgrade(request, socket, head, (ws) => {
          this.wss!.emit('connection', ws, request);
        });
      }
    });

    this.wss.on('connection', (ws: WebSocket, request: http.IncomingMessage) => {
      console.log(`[Telephony Media Stream] Incoming WebSocket connection (${request.url}) from ${request.socket.remoteAddress}`);
      this.handleConnection(ws, request);
    });

    console.log('✓ [Telephony Media Stream] Bidirectional WebSocket mounted on /media-stream (Twilio / Plivo / Exotel)');
  }

  /**
   * Handle incoming Twilio Media Stream WebSocket connection
   */
  private handleConnection(ws: WebSocket, request: http.IncomingMessage): void {
    let currentStreamSid: string | null = null;
    const urlObj = new URL(request.url || '/media-stream', 'http://localhost');
    const urlParams: Record<string, string> = {};
    urlObj.searchParams.forEach((v, k) => {
      urlParams[k] = v;
    });

    ws.on('message', async (data: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(data.toString());
        const eventType = msg.event;

        switch (eventType) {
          case 'connected':
            console.log('[Telephony Media Stream] Protocol handshake acknowledged.');
            break;

          case 'start':
            currentStreamSid = msg.streamSid || msg.stream_sid || msg.start?.streamId || msg.start?.stream_sid || `stream_${Date.now()}`;
            await this.handleStreamStart(ws, msg, urlParams);
            break;

          case 'media': {
            const payload = msg.media?.payload || msg.media?.chunk;
            const streamKey = currentStreamSid || msg.streamSid || msg.streamId || msg.stream_sid;
            if (streamKey && payload) {
              this.handleInboundAudio(streamKey, payload);
            }
            break;
          }

          case 'playedStream':
          case 'checkpoint':
          case 'mark':
            if (currentStreamSid) {
              const session = this.sessions.get(currentStreamSid);
              const markName = msg.mark?.name || msg.name || '';
              if (session && (markName.startsWith('ai_turn_end') || eventType === 'playedStream')) {
                session.isAiSpeaking = false;
                console.log(`[Telephony Media Stream] Completed playback on handset: ${markName || eventType}`);
              }
            }
            break;

          case 'stop':
            if (currentStreamSid) {
              console.log(`[Telephony Media Stream] Stream stopped by carrier for ${currentStreamSid}`);
              await this.handleStreamStop(currentStreamSid);
            }
            break;
        }
      } catch (err) {
        console.warn('[Telephony Media Stream] Message handling error:', err);
      }
    });

    ws.on('close', async () => {
      if (currentStreamSid) {
        console.log(`[Twilio Media Stream] Client socket closed for ${currentStreamSid}`);
        await this.handleStreamStop(currentStreamSid);
      }
    });

    ws.on('error', (err) => {
      console.error('[Twilio Media Stream] Socket error:', err);
    });
  }

  /**
   * On Stream Start: Initialize Deepgram STT, session state, and deliver initial greeting
   */
  private async handleStreamStart(ws: WebSocket, msg: any, urlParams: Record<string, string> = {}): Promise<void> {
    const streamSid = msg.streamSid || msg.stream_sid || msg.start?.streamId || msg.start?.stream_sid || `stream_${Date.now()}`;
    const callSid = msg.start?.callSid || msg.start?.callId || msg.start?.call_sid || msg.callSid || `call_${Date.now()}`;

    const plivoExtra: Record<string, string> = {};
    if (typeof msg.start?.extra_headers === 'string') {
      for (const pair of msg.start.extra_headers.split(',')) {
        const [k, ...rest] = pair.split('=');
        if (k && rest.length > 0) plivoExtra[k.trim()] = rest.join('=').trim();
      }
    }

    const customParams = {
      ...urlParams,
      ...plivoExtra,
      ...(msg.start?.customParameters || {}),
      ...(msg.start?.custom_parameters || {})
    };

    const detectedProvider = (customParams.provider || (msg.start?.streamId ? 'plivo' : msg.start?.stream_sid ? 'exotel' : 'twilio')).toLowerCase();
    const streamProvider: 'twilio' | 'plivo' | 'exotel' =
      detectedProvider === 'plivo' ? 'plivo' : detectedProvider === 'exotel' ? 'exotel' : 'twilio';

    const callId = customParams.callId || `pstn_${Date.now()}`;
    const language = normalizeLangCode(customParams.language || customParams.lang || 'en');
    const customerName = customParams.customerName || customParams.name || 'Customer';
    const customerId = customParams.customerId || undefined;
    const agentId = customParams.agentId || undefined;

    console.log(`[Telephony Media Stream:${streamProvider.toUpperCase()}] Started stream ${streamSid} for Call ${callId} (${callSid}) in ${language.toUpperCase()}`);

    const session: ActiveMediaStreamSession = {
      streamSid,
      streamProvider,
      callSid,
      callId,
      language,
      customerName,
      customerId,
      agentId,
      aiAutonomous: true,
      ws,
      isAiSpeaking: false,
      currentPlaybackCancel: false,
      recordedCustomerChunks: [],
      recordedAiChunks: [],
      callStartTime: Date.now(),
      lastCustomerInterim: '',
      activeTurnId: 0
    };

    this.sessions.set(streamSid, session);

    // 1. Link CallRecord in database and mark status as active / in-progress
    try {
      const existingCall = await prisma.callRecord.findFirst({
        where: {
          OR: [
            { callId },
            { providerCallSid: callSid }
          ]
        }
      });

      if (existingCall) {
        await prisma.callRecord.update({
          where: { id: existingCall.id },
          data: {
            status: 'active',
            providerCallSid: callSid
          }
        });
      }

      // Notify Dashboards
      if (this.io) {
        this.io.to('role:agent').to('role:admin').emit('call:status_changed', {
          callId,
          status: 'active',
          providerCallSid: callSid
        });
        this.io.to('role:agent').to('role:admin').emit('telephony:status_update', {
          callId,
          status: 'active',
          providerCallSid: callSid
        });
      }
    } catch (dbErr) {
      console.warn('[Twilio Media Stream] DB update warning on stream start:', dbErr);
    }

    // 2. Initialize Deepgram Nova-2 Live Streaming STT
    this.initDeepgramStream(session);

    // 3. Deliver initial voice greeting introduction
    setTimeout(() => {
      this.playInitialGreeting(session);
    }, 400);
  }

  /**
   * Initialize Deepgram Streaming STT for 8000Hz mu-law audio
   */
  private initDeepgramStream(session: ActiveMediaStreamSession): void {
    const deepgramKey = process.env.DEEPGRAM_API_KEY?.trim();
    if (!deepgramKey || deepgramKey.includes('your-')) {
      console.warn('[Twilio Media Stream] Deepgram key missing. Activating Whisper STT fallback stream (Groq / kaira-stt / OpenAI).');
      void whisperSttProvider.createStream({
        language: session.language,
        sampleRate: 8000,
        endpointingMs: 650
      }).then((stream) => {
        session.whisperStream = stream;
        stream.onTranscript((ev) => {
          if (!ev.text) return;
          if (session.isAiSpeaking && ev.text.length > 2) {
            this.handleBargeIn(session);
          }
          if (this.io) {
            this.io.to('role:agent').to('role:admin').emit('telephony:interim_transcript', {
              callId: session.callId,
              text: ev.text,
              isFinal: true,
              speaker: 'customer'
            });
          }
          if (ev.text.length > 1) {
            this.processCustomerSpeechTurn(session, ev.text);
          }
        });
      }).catch((err) => {
        console.warn('[Twilio Media Stream] Whisper fallback stream warning:', err);
      });
      return;
    }

    const lang = session.language === 'ta' ? 'ta' : session.language === 'hi' ? 'hi' : 'en-IN';
    const params = new URLSearchParams({
      model: lang === 'en-IN' ? 'nova-2' : 'general',
      language: lang,
      encoding: 'mulaw',
      sample_rate: '8000',
      channels: '1',
      smart_format: 'true',
      punctuate: 'true',
      interim_results: 'true',
      endpointing: '350'
    });

    const wsUrl = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    const dgWs = new WebSocket(wsUrl, {
      headers: { Authorization: `Token ${deepgramKey}` }
    });

    session.deepgramWs = dgWs;

    dgWs.on('open', () => {
      console.log(`[Twilio Media Stream] Deepgram streaming connected for Call ${session.callId} (${lang})`);
    });

    dgWs.on('message', (data: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(data.toString());
        if (parsed.type === 'Results' && parsed.channel?.alternatives?.[0]) {
          const alt = parsed.channel.alternatives[0];
          const transcript = (alt.transcript || '').trim();
          if (!transcript) return;

          const isFinal = Boolean(parsed.is_final);
          const isSpeechFinal = Boolean(parsed.speech_final);

          // 1. Interruption / Barge-in Detection
          if (session.isAiSpeaking && transcript.length > 2) {
            console.log(`[Twilio Media Stream] 🛑 Customer interrupted AI during speech: "${transcript}"`);
            this.handleBargeIn(session);
          }

          // 2. Emit Live Interim Transcript to Dashboards
          if (this.io) {
            this.io.to('role:agent').to('role:admin').emit('telephony:interim_transcript', {
              callId: session.callId,
              text: transcript,
              isFinal: isFinal || isSpeechFinal,
              speaker: 'customer'
            });
          }

          // 3. Process Final Customer Turn
          if (isSpeechFinal || (isFinal && transcript.length > 3)) {
            session.lastCustomerInterim = '';
            this.processCustomerSpeechTurn(session, transcript);
          }
        }
      } catch (err) {
        console.warn('[Twilio Media Stream] Deepgram message parsing error:', err);
      }
    });

    dgWs.on('error', (err) => {
      console.error(`[Twilio Media Stream] Deepgram error for Call ${session.callId}:`, err);
    });

    dgWs.on('close', () => {
      console.log(`[Twilio Media Stream] Deepgram stream closed for Call ${session.callId}`);
    });
  }

  /**
   * Handle incoming raw mu-law audio chunk from customer
   */
  private handleInboundAudio(streamSid: string, payloadBase64: string): void {
    const session = this.sessions.get(streamSid);
    if (!session) return;

    try {
      const rawChunk = Buffer.from(payloadBase64, 'base64');
      session.recordedCustomerChunks.push(rawChunk);

      // Forward directly to Deepgram streaming STT or Whisper fallback VAD stream
      if (session.deepgramWs && session.deepgramWs.readyState === WebSocket.OPEN) {
        session.deepgramWs.send(rawChunk);
      } else if (session.whisperStream) {
        session.whisperStream.write(rawChunk);
      }
    } catch { }
  }

  /**
   * Handle Customer Barge-In (Interruption): Immediately silence AI speech on customer handset
   */
  public handleBargeIn(session: ActiveMediaStreamSession): void {
    session.currentPlaybackCancel = true;
    session.isAiSpeaking = false;

    // Clear audio buffer on carrier line (Twilio / Plivo / Exotel)
    if (session.ws && session.ws.readyState === WebSocket.OPEN) {
      if (session.streamProvider === 'plivo') {
        session.ws.send(JSON.stringify({
          event: 'clearAudio',
          streamId: session.streamSid
        }));
      } else {
        session.ws.send(JSON.stringify({
          event: 'clear',
          streamSid: session.streamSid
        }));
      }
    }

    if (this.io) {
      this.io.to('role:agent').to('role:admin').emit('call:barge_in', {
        callId: session.callId,
        timestamp: Date.now()
      });
    }
  }

  /**
   * Deliver Natural Welcome Greeting upon customer pickup
   */
  private async playInitialGreeting(session: ActiveMediaStreamSession): Promise<void> {
    const lang = session.language;
    const nameSuffix = session.customerName !== 'Customer' ? ` ${session.customerName}` : '';
    const greetingText = lang === 'ta'
      ? `வணக்கம்${nameSuffix}! Kaira Technologies, Kovilpatti-க்கு வரவேற்கிறோம். நான் Kaira, உங்கள் AI உதவியாளர். எப்படி உதவ முடியும்?`
      : lang === 'tanglish'
        ? `Vanakkam${nameSuffix}! Kaira Technologies, Kovilpatti-ku varaverkirom. Naan Kaira, unga AI assistant. Ungalukku eppadi help pannalam?`
        : `Hello${nameSuffix}! Welcome to Kaira Technologies, Kovilpatti. I am Kaira, your AI voice assistant. How may I assist you today?`;

    // Persist transcript
    try {
      const call = await prisma.callRecord.findFirst({ where: { callId: session.callId } });
      if (call) {
        await prisma.callTranscript.create({
          data: {
            callRecordId: call.id,
            sender: 'ai',
            senderName: 'KAIRA AI Specialist',
            text: greetingText,
            language: lang
          }
        });
      }
    } catch { }

    if (this.io) {
      const payload = {
        callId: session.callId,
        sender: 'ai',
        senderName: 'KAIRA AI Specialist',
        text: greetingText,
        language: lang,
        timestamp: new Date().toISOString()
      };
      this.io.to('role:agent').to('role:admin').emit('call:transcript', payload);
      this.io.to('role:agent').to('role:admin').emit('call:live_transcript', payload);
    }

    await this.synthesizeAndStreamToTwilio(session, greetingText);
  }

  /**
   * Process Customer Question with Conversational Intelligence & DeepSeek LLM
   */
  private async processCustomerSpeechTurn(session: ActiveMediaStreamSession, customerText: string): Promise<void> {
    const turnId = ++session.activeTurnId;
    console.log(`[Twilio Media Stream] Processing turn #${turnId} for Call ${session.callId}: "${customerText}"`);

    // 1. Record customer transcript in DB and emit to Dashboards
    try {
      const call = await prisma.callRecord.findFirst({ where: { callId: session.callId } });
      if (call) {
        await prisma.callTranscript.create({
          data: {
            callRecordId: call.id,
            sender: 'customer',
            senderName: session.customerName || 'Customer',
            text: customerText,
            language: session.language
          }
        });
      }
    } catch { }

    if (this.io) {
      const payload = {
        callId: session.callId,
        sender: 'customer',
        senderName: session.customerName || 'Customer',
        text: customerText,
        language: session.language,
        timestamp: new Date().toISOString()
      };
      this.io.to('role:agent').to('role:admin').emit('call:transcript', payload);
      this.io.to('role:agent').to('role:admin').emit('call:live_transcript', payload);
    }

    // 2. If a human agent has taken over, do not synthesize autonomous AI response
    if (!session.aiAutonomous) {
      console.log(`[Twilio Media Stream] Call ${session.callId} is in human takeover mode. Skipping autonomous AI response.`);
      return;
    }

    // 3. Query Conversational Intelligence Engine (RAG + DeepSeek / Gemini)
    const turnResponse = await conversationalIntelligenceService.handleTurn({
      callId: session.callId,
      query: customerText,
      language: session.language,
      customerContext: {
        customerName: session.customerName,
        customerId: session.customerId
      }
    });

    // If turn has been superseded or cancelled by a newer interruption, do not output
    if (session.activeTurnId !== turnId) return;

    // 3. Check for Human Specialist Handover
    if (turnResponse.requiresTransfer) {
      console.log(`[Twilio Media Stream] 🚨 Handover triggered for Call ${session.callId}: ${turnResponse.transferReason}`);
      const transferNotice = session.language === 'ta'
        ? 'தயவுசெய்து காத்திருங்கள், உங்கள் அழைப்பை எங்கள் வாடிக்கையாளர் சேவை நிபுணருடன் இணைக்கிறேன்.'
        : 'Please hold for just a moment while I connect your call with a customer support specialist.';

      if (this.io) {
        this.io.to('role:agent').to('role:admin').emit('telephony:transfer_requested', {
          callId: session.callId,
          customerName: session.customerName,
          customerPhone: session.customerPhone,
          reason: turnResponse.transferReason || 'Customer requested human support',
          lastQuestion: customerText
        });
      }

      await this.synthesizeAndStreamToTwilio(session, transferNotice);
      return;
    }

    // 4. Record and stream AI response
    let answerText = turnResponse.answer;
    if (session.language === 'ta' && !/[\u0B80-\u0BFF]/.test(answerText)) {
      try {
        answerText = await translationService.translateText(answerText, 'ta', 'en');
      } catch { }
    }

    try {
      const call = await prisma.callRecord.findFirst({ where: { callId: session.callId } });
      if (call) {
        await prisma.callTranscript.create({
          data: {
            callRecordId: call.id,
            sender: 'ai',
            senderName: 'KAIRA AI Specialist',
            text: answerText,
            language: session.language
          }
        });
      }
    } catch { }

    if (this.io) {
      const payload = {
        callId: session.callId,
        sender: 'ai',
        senderName: 'KAIRA AI Specialist',
        text: answerText,
        intent: turnResponse.intent,
        language: session.language,
        timestamp: new Date().toISOString()
      };
      this.io.to('role:agent').to('role:admin').emit('call:transcript', payload);
      this.io.to('role:agent').to('role:admin').emit('call:live_transcript', payload);
    }

    await this.synthesizeAndStreamToTwilio(session, answerText);
  }

  /**
   * Synthesize natural speech with ElevenLabs / Google TTS and stream mu-law chunks to Twilio
   */
  private async synthesizeAndStreamToTwilio(session: ActiveMediaStreamSession, text: string): Promise<void> {
    if (!text || !session.ws || session.ws.readyState !== WebSocket.OPEN) return;

    session.isAiSpeaking = true;
    session.currentPlaybackCancel = false;

    let mulawBuffer: Buffer | null = null;

    // 1. Try ElevenLabs Multilingual v2 with direct ulaw_8000 format
    const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (elevenKey && elevenKey.startsWith('sk_')) {
      try {
        const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || 'EXAVITQu4vr4xnSDxMaL';
        const modelId = 'eleven_multilingual_v2';
        const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=ulaw_8000`;

        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'xi-api-key': elevenKey
          },
          body: JSON.stringify({
            text,
            model_id: modelId,
            voice_settings: { stability: 0.5, similarity_boost: 0.8 }
          })
        });

        if (resp.ok) {
          mulawBuffer = Buffer.from(await resp.arrayBuffer());
          console.log(`[Twilio Media Stream] Synthesized ${mulawBuffer.length} bytes ulaw_8000 via ElevenLabs.`);
        }
      } catch (err) {
        console.warn('[Twilio Media Stream] ElevenLabs synthesis warning:', err);
      }
    }

    // 2. Try Free Microsoft Edge Neural TTS (converted to 8kHz mu-law)
    if (!mulawBuffer && edgeTtsProvider.isConfigured()) {
      try {
        const edgeMp3 = await edgeTtsProvider.synthesize(text, session.language);
        const converted = await convertAudioToMuLaw8k(edgeMp3);
        if (converted && converted.length > 0) {
          mulawBuffer = converted;
          console.log(`[Twilio Media Stream] Synthesized ${mulawBuffer.length} bytes ulaw_8000 via Edge Neural TTS.`);
        }
      } catch (err) {
        console.warn('[Twilio Media Stream] Edge Neural TTS fallback warning:', err);
      }
    }

    // 3. Fallback: Google Cloud TTS
    if (!mulawBuffer && googleTtsProvider.isConfigured()) {
      try {
        const langCode = session.language === 'ta' ? 'ta-IN' : 'en-IN';
        const googleBuf = await googleTtsProvider.synthesize(text, langCode);
        if (googleBuf && googleBuf.length > 0) {
          mulawBuffer = googleBuf;
        }
      } catch (err) {
        console.warn('[Twilio Media Stream] Google TTS fallback warning:', err);
      }
    }

    if (!mulawBuffer || mulawBuffer.length === 0) {
      console.warn('[Twilio Media Stream] Could not synthesize audio stream; skipping outbound playback.');
      session.isAiSpeaking = false;
      return;
    }

    // Record AI speech chunks into session recorder buffer
    session.recordedAiChunks.push(mulawBuffer);

    // 3. Stream in 20ms chunks (160 bytes at 8000Hz 8-bit mu-law) to Twilio
    const CHUNK_SIZE = 160;
    const CHUNK_DELAY_MS = 20;

    for (let offset = 0; offset < mulawBuffer.length; offset += CHUNK_SIZE) {
      if (session.currentPlaybackCancel || session.ws.readyState !== WebSocket.OPEN) {
        console.log('[Telephony Media Stream] Audio streaming cancelled by interruption.');
        break;
      }

      const chunk = mulawBuffer.subarray(offset, Math.min(offset + CHUNK_SIZE, mulawBuffer.length));
      if (session.streamProvider === 'plivo') {
        session.ws.send(JSON.stringify({
          event: 'playAudio',
          media: {
            contentType: 'audio/x-mulaw',
            sampleRate: 8000,
            payload: chunk.toString('base64')
          }
        }));
      } else {
        session.ws.send(JSON.stringify({
          event: 'media',
          streamSid: session.streamSid,
          media: {
            payload: chunk.toString('base64')
          }
        }));
      }

      await new Promise(r => setTimeout(r, CHUNK_DELAY_MS));
    }

    // Send mark / checkpoint to detect when caller finishes hearing this sentence
    if (!session.currentPlaybackCancel && session.ws.readyState === WebSocket.OPEN) {
      if (session.streamProvider === 'plivo') {
        session.ws.send(JSON.stringify({
          event: 'checkpoint',
          streamId: session.streamSid,
          name: `ai_turn_end_${Date.now()}`
        }));
      } else {
        session.ws.send(JSON.stringify({
          event: 'mark',
          streamSid: session.streamSid,
          mark: {
            name: `ai_turn_end_${Date.now()}`
          }
        }));
      }
    }
  }

  /**
   * Finalize Call on Disconnection: Save Dual-Voice Recording, Transcripts & Outcomes
   */
  private async handleStreamStop(streamSid: string): Promise<void> {
    const session = this.sessions.get(streamSid);
    if (!session) return;
    this.sessions.delete(streamSid);

    try {
      if (session.deepgramWs && session.deepgramWs.readyState === WebSocket.OPEN) {
        session.deepgramWs.close();
      }
      if (session.whisperStream) {
        session.whisperStream.finish();
      }
    } catch { }

    const duration = Math.max(1, Math.round((Date.now() - session.callStartTime) / 1000));
    console.log(`[Twilio Media Stream] Finalizing Call ${session.callId} (Duration: ${duration}s)`);

    // 1. Generate and save Dual-Voice mixed audio recording
    let recordingUrl: string | null = null;
    try {
      const customerAudio = Buffer.concat(session.recordedCustomerChunks);
      const aiAudio = Buffer.concat(session.recordedAiChunks);
      const mixedAudio = mixMuLawBuffers(customerAudio, aiAudio);

      if (mixedAudio.length > 0) {
        const recordingsDir = path.resolve(process.cwd(), 'uploads/recordings');
        if (!fs.existsSync(recordingsDir)) {
          fs.mkdirSync(recordingsDir, { recursive: true });
        }

        const wavHeader = createMuLawWavHeader(mixedAudio.length, 8000, 1);
        const wavFileBuffer = Buffer.concat([wavHeader, mixedAudio]);
        const filePath = path.resolve(recordingsDir, `${session.callId}.wav`);
        fs.writeFileSync(filePath, wavFileBuffer);

        recordingUrl = `/api/calls/${session.callId}/recording`;
        console.log(`[Twilio Media Stream] Saved mixed dual-voice recording: ${filePath} (${wavFileBuffer.length} bytes)`);

        const call = await prisma.callRecord.findFirst({ where: { callId: session.callId } });
        if (call) {
          await prisma.callRecord.update({
            where: { id: call.id },
            data: {
              recordingUrl,
              recordingStatus: 'completed',
              recordingDuration: duration,
              recordingSizeBytes: wavFileBuffer.length
            }
          });

          await prisma.callRecording.upsert({
            where: { callRecordId: call.id },
            update: {
              consentStatus: 'granted',
              recordingStatus: 'completed',
              storagePath: filePath,
              fileName: `${session.callId}.wav`,
              fileSize: wavFileBuffer.length,
              duration
            },
            create: {
              callId: session.callId,
              callRecordId: call.id,
              consentStatus: 'granted',
              recordingStatus: 'completed',
              storagePath: filePath,
              fileName: `${session.callId}.wav`,
              fileSize: wavFileBuffer.length,
              duration
            }
          });
        }
      }
    } catch (recErr) {
      console.warn('[Twilio Media Stream] Error saving dual-voice recording:', recErr);
    }

    // 2. Mark Call Record as Completed in Database
    try {
      const call = await prisma.callRecord.findFirst({ where: { callId: session.callId } });
      if (call) {
        await prisma.callRecord.update({
          where: { id: call.id },
          data: {
            status: 'completed',
            endTime: new Date(),
            duration
          }
        });
      }
    } catch (dbErr) {
      console.warn('[Twilio Media Stream] Error updating call status:', dbErr);
    }

    // 3. Notify Dashboards
    if (this.io) {
      this.io.to('role:agent').to('role:admin').emit('call:status_changed', {
        callId: session.callId,
        status: 'completed',
        duration,
        recordingUrl
      });
      this.io.to('role:agent').to('role:admin').emit('telephony:status_update', {
        callId: session.callId,
        status: 'completed',
        duration,
        recordingUrl
      });
    }
  }

  /**
   * Find an active session by streamSid or callId
   */
  public getSession(identifier: string): ActiveMediaStreamSession | undefined {
    if (this.sessions.has(identifier)) {
      return this.sessions.get(identifier);
    }
    for (const session of this.sessions.values()) {
      if (session.callId === identifier) {
        return session;
      }
    }
    return undefined;
  }

  /**
   * Human Takeover: Pauses AI autonomy and transfers session to human agent
   */
  public takeoverCall(callId: string, agentId?: string): boolean {
    const session = this.getSession(callId);
    if (session) {
      session.aiAutonomous = false;
      if (agentId) {
        session.agentId = agentId;
      }
      if (session.isAiSpeaking) {
        this.handleBargeIn(session);
      }
      return true;
    }
    return false;
  }
}

export const telephonyMediaStreamService = TelephonyMediaStreamService.getInstance();
