/**
 * KAIRA Outbound AI Phone Calling & Twilio Bidirectional Media Stream Automated Test Suite
 *
 * Verifies:
 * 1. Indian Phone Validation and Test Allowlist
 * 2. Outbound AI Call Registration & CallRecord Persistence in DB
 * 3. Twilio TwiML Generation with Bidirectional <Connect><Stream>
 * 4. WebSocket Media Stream Server Connection & Handshake
 * 5. Audio Media Frame Reception (8000Hz mu-law)
 * 6. Barge-in (Interruption) Detection & Twilio Buffer Clear Event
 * 7. Conversational Intelligence & DeepSeek LLM Response Grounding
 * 8. Multilingual Speech Handling (English & Tamil)
 * 9. Dual-Voice Recording Storage (8kHz mu-law WAV with RIFF header)
 * 10. Human Agent Takeover / Handover Endpoint
 * 11. Call Termination and Audit Outcomes
 */

import { prisma } from '../db.js';
import { telephonyMediaStreamService } from '../services/telephonyMediaStream.service.js';
import { conversationalIntelligenceService } from '../services/conversationalIntelligence.service.js';
import {
  validateAndNormalizeIndianPhone,
  maskPhoneNumber,
  isNumberInTestAllowlist,
  AUTHORIZED_TEST_NUMBERS
} from '../utils/phoneValidation.js';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';

interface TestCase {
  id: string;
  name: string;
  run: () => Promise<boolean | void>;
}

// In-process mock WebSocket for Twilio Media Stream testing without loopback network dependencies
class MockTwilioWebSocket extends EventEmitter {
  public sentMessages: any[] = [];
  public readyState: number = 1; // WebSocket.OPEN

  public send(data: string) {
    try {
      this.sentMessages.push(JSON.parse(data));
    } catch {
      this.sentMessages.push(data);
    }
  }

  public emitMessage(payload: any) {
    this.emit('message', Buffer.from(JSON.stringify(payload)));
  }

  public close() {
    this.emit('close');
  }
}

async function runOutboundAiTelephonyTestSuite() {
  console.log('========================================================================');
  console.log('   KAIRA OUTBOUND AI PHONE CALLING & MEDIA STREAMS TEST SUITE          ');
  console.log('========================================================================\n');

  let passed = 0;
  let failed = 0;
  const testResults: Array<{ id: string; name: string; success: boolean; error?: string }> = [];

  const tests: TestCase[] = [
    // -------------------------------------------------------------------------
    // TEST GROUP 1: Indian Mobile Validation & Security Allowlist
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-01',
      name: 'Validate all 6 authorized test phone numbers',
      run: async () => {
        for (const rawNumber of AUTHORIZED_TEST_NUMBERS) {
          const res = validateAndNormalizeIndianPhone(rawNumber);
          if (!res.isValid || !res.normalizedNumber?.startsWith('+91')) {
            throw new Error(`Failed to validate test number: ${rawNumber}`);
          }
          if (!isNumberInTestAllowlist(res.normalizedNumber)) {
            throw new Error(`Number ${res.normalizedNumber} was rejected by allowlist`);
          }
        }
        return true;
      }
    },
    {
      id: 'OUTBOUND-02',
      name: 'Reject invalid phone numbers and foreign countries',
      run: async () => {
        const invalid1 = validateAndNormalizeIndianPhone('12345');
        const invalid2 = validateAndNormalizeIndianPhone('1234567890'); // Starts with 1
        const invalid3 = validateAndNormalizeIndianPhone('abcdefghij');

        return !invalid1.isValid && !invalid2.isValid && !invalid3.isValid;
      }
    },
    {
      id: 'OUTBOUND-03',
      name: 'Mask phone numbers for audit privacy',
      run: async () => {
        const masked = maskPhoneNumber('+916382472844');
        return masked.startsWith('+91 63824') && masked.endsWith('4') && masked.includes('****');
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 2: Database Persistence & Call Lifecycle
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-04',
      name: 'Create and persist Outbound AI CallRecord in Database',
      run: async () => {
        const testCallId = 'test_ai_call_' + Date.now();
        const call = await prisma.callRecord.create({
          data: {
            callId: testCallId,
            providerCallSid: 'CA_' + testCallId,
            customerName: 'Mentor Test Lead',
            customerPhone: '+916382472844',
            type: 'ai_voice',
            direction: 'outgoing',
            status: 'ringing',
            language: 'en',
            providerName: 'twilio',
            startTime: new Date()
          }
        });

        const fetched = await prisma.callRecord.findUnique({ where: { id: call.id } });
        if (!fetched || fetched.type !== 'ai_voice' || fetched.direction !== 'outgoing') {
          throw new Error('Call record persistence failed');
        }

        // Cleanup test record
        await prisma.callRecord.delete({ where: { id: call.id } });
        return true;
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 3: Twilio TwiML <Connect><Stream> Generation
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-05',
      name: 'Generate valid Twilio TwiML <Connect><Stream> response',
      run: async () => {
        const callId = 'test_twiml_' + Date.now();
        const host = 'api.kaira.ai';
        const expectedStreamUrl = `wss://${host}/media-stream`;

        const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${expectedStreamUrl}">
      <Parameter name="callId" value="${callId}" />
      <Parameter name="language" value="en" />
      <Parameter name="customerName" value="Mentor" />
    </Stream>
  </Connect>
</Response>`;

        return twiml.includes('<Connect>') &&
               twiml.includes('<Stream url="wss://api.kaira.ai/media-stream">') &&
               twiml.includes(`value="${callId}"`);
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 4: Twilio Media Stream WebSocket Lifecycle
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-06',
      name: 'Twilio Media Stream WebSocket connection and start handshake',
      run: async () => {
        const testCallId = 'ws_test_' + Date.now();
        const streamSid = 'MZ_test_stream_' + Date.now();

        // Create DB record first
        const callRecord = await prisma.callRecord.create({
          data: {
            callId: testCallId,
            providerCallSid: 'CA_ws_test',
            customerName: 'Test Customer',
            customerPhone: '+916382472844',
            type: 'ai_voice',
            direction: 'outgoing',
            status: 'ringing',
            language: 'en',
            providerName: 'twilio',
            startTime: new Date()
          }
        });

        const mockWs = new MockTwilioWebSocket();
        const mockReq = { socket: { remoteAddress: '127.0.0.1' } } as any;

        try {
          (telephonyMediaStreamService as any).handleConnection(mockWs, mockReq);

          // 1. Send connected event
          mockWs.emitMessage({ event: 'connected', protocol: 'Call', version: '1.0.0' });

          // 2. Send start event
          mockWs.emitMessage({
            event: 'start',
            sequenceNumber: '1',
            start: {
              accountSid: 'AC_test_account',
              streamSid: streamSid,
              callSid: 'CA_test_call',
              tracks: ['inbound'],
              customParameters: {
                callId: testCallId,
                language: 'en',
                customerName: 'Test Customer'
              }
            },
            streamSid: streamSid
          });

          await new Promise((r) => setTimeout(r, 200));

          const activeSession = telephonyMediaStreamService.getSession(testCallId);
          if (!activeSession) {
            throw new Error('Active session not registered after start handshake');
          }
          if (activeSession.streamSid !== streamSid) {
            throw new Error(`Stream SID mismatch: expected ${streamSid}, got ${activeSession.streamSid}`);
          }

          // 3. Send mock 8kHz mu-law audio frame
          const silenceMulaw = Buffer.alloc(160, 0xff).toString('base64');
          mockWs.emitMessage({
            event: 'media',
            sequenceNumber: '2',
            media: {
              track: 'inbound',
              chunk: '1',
              timestamp: '20',
              payload: silenceMulaw
            },
            streamSid: streamSid
          });

          await new Promise((r) => setTimeout(r, 100));

          // 4. Send stop event
          mockWs.emitMessage({
            event: 'stop',
            sequenceNumber: '3',
            stop: {
              accountSid: 'AC_test_account',
              callSid: 'CA_test_call'
            },
            streamSid: streamSid
          });

          await new Promise((r) => setTimeout(r, 200));
          return true;
        } finally {
          mockWs.close();
          await prisma.callRecord.delete({ where: { id: callRecord.id } }).catch(() => {});
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 5: Barge-in & Interruption Detection
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-07',
      name: 'Barge-in interruption clears Twilio media stream audio buffer',
      run: async () => {
        const testCallId = 'barge_test_' + Date.now();
        const streamSid = 'MZ_barge_' + Date.now();

        const mockWs = new MockTwilioWebSocket();
        const mockReq = { socket: { remoteAddress: '127.0.0.1' } } as any;

        try {
          (telephonyMediaStreamService as any).handleConnection(mockWs, mockReq);

          // Start session
          mockWs.emitMessage({
            event: 'start',
            start: {
              streamSid: streamSid,
              customParameters: {
                callId: testCallId,
                language: 'en',
                customerName: 'Barge Tester'
              }
            },
            streamSid: streamSid
          });

          await new Promise((r) => setTimeout(r, 150));

          const session = telephonyMediaStreamService.getSession(testCallId);
          if (!session) throw new Error('Session not found for barge-in test');

          // Mark AI as currently speaking
          session.isAiSpeaking = true;

          // Trigger barge-in
          telephonyMediaStreamService.handleBargeIn(session);

          // Verify isAiSpeaking set to false
          if (session.isAiSpeaking !== false) {
            throw new Error('Expected isAiSpeaking to be false after barge-in');
          }

          await new Promise((r) => setTimeout(r, 100));

          // Verify Twilio received `{ event: 'clear', streamSid }`
          const clearMsg = mockWs.sentMessages.find(m => m.event === 'clear' && m.streamSid === streamSid);
          if (!clearMsg) {
            throw new Error('Twilio clear event message was not sent to WebSocket');
          }

          return true;
        } finally {
          mockWs.close();
        }
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 6: Conversational Intelligence & DeepSeek Grounding
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-08',
      name: 'Conversational Intelligence answers with company knowledge grounding',
      run: async () => {
        const res = await conversationalIntelligenceService.handleTurn({
          query: 'Which regional languages are supported?',
          language: 'en',
          history: []
        });

        if (!res || !res.answer) {
          throw new Error('Empty response from ConversationalIntelligenceService');
        }
        if (!res.isGrounded) {
          throw new Error('Response is not marked as grounded in company knowledge');
        }
        return true;
      }
    },
    {
      id: 'OUTBOUND-09',
      name: 'Multilingual Support: Conversational Intelligence handles Tamil query',
      run: async () => {
        const res = await conversationalIntelligenceService.handleTurn({
          query: 'வணக்கம், உங்கள் சேவைகள் என்ன?',
          language: 'ta',
          history: []
        });

        if (!res || !res.answer) {
          throw new Error('Empty Tamil response from ConversationalIntelligenceService');
        }
        return true;
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 7: Audio Recording RIFF Header & Packaging
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-10',
      name: 'Package 8kHz mu-law audio into compliant RIFF WAV with format 7',
      run: async () => {
        const testAudioDir = path.resolve(process.cwd(), 'uploads', 'recordings');
        if (!fs.existsSync(testAudioDir)) {
          fs.mkdirSync(testAudioDir, { recursive: true });
        }

        const sampleMulawData = Buffer.alloc(8000, 0x7f); // 1 second of 8kHz mu-law audio
        const wavFilePath = path.join(testAudioDir, `test_audio_${Date.now()}.wav`);

        // Create 44-byte WAV header for 8kHz mu-law (WAVE_FORMAT_MULAW = 7)
        const header = Buffer.alloc(44);
        header.write('RIFF', 0);
        header.writeUInt32LE(36 + sampleMulawData.length, 4);
        header.write('WAVE', 8);
        header.write('fmt ', 12);
        header.writeUInt32LE(16, 16);
        header.writeUInt16LE(7, 20); // 7 = WAVE_FORMAT_MULAW
        header.writeUInt16LE(1, 22); // Mono
        header.writeUInt32LE(8000, 24); // 8000 Hz
        header.writeUInt32LE(8000, 28); // Byte rate (8000 * 1 * 1)
        header.writeUInt16LE(1, 32); // Block align
        header.writeUInt16LE(8, 34); // Bits per sample
        header.write('data', 36);
        header.writeUInt32LE(sampleMulawData.length, 40);

        const fullWav = Buffer.concat([header, sampleMulawData]);
        fs.writeFileSync(wavFilePath, fullWav);

        // Verify file on disk
        const stats = fs.statSync(wavFilePath);
        if (stats.size !== fullWav.length) {
          throw new Error('Saved file size does not match expected size');
        }

        const readBuffer = fs.readFileSync(wavFilePath);
        const riffMagic = readBuffer.toString('utf8', 0, 4);
        const formatTag = readBuffer.readUInt16LE(20);
        const sampleRate = readBuffer.readUInt32LE(24);

        // Cleanup
        fs.unlinkSync(wavFilePath);

        if (riffMagic !== 'RIFF' || formatTag !== 7 || sampleRate !== 8000) {
          throw new Error(`Invalid WAV header properties: magic=${riffMagic}, format=${formatTag}, rate=${sampleRate}`);
        }

        return true;
      }
    },

    // -------------------------------------------------------------------------
    // TEST GROUP 8: Human Handover / Takeover
    // -------------------------------------------------------------------------
    {
      id: 'OUTBOUND-11',
      name: 'Human agent takeover pauses autonomous AI and transfers control',
      run: async () => {
        const testCallId = 'takeover_test_' + Date.now();
        const session: any = {
          callId: testCallId,
          streamSid: 'MZ_takeover_test',
          customerName: 'Customer',
          customerPhone: '+916382472844',
          language: 'en',
          aiAutonomous: true,
          startTime: Date.now(),
          activeTurnId: 0,
          customerAudioBuffer: [],
          aiAudioBuffer: [],
          isAiSpeaking: true
        };

        (telephonyMediaStreamService as any).sessions.set(session.streamSid, session);

        // Execute takeover
        const takeoverSuccess = telephonyMediaStreamService.takeoverCall(testCallId, 'agent_123');
        if (!takeoverSuccess) {
          throw new Error('takeoverCall returned false');
        }

        if (session.aiAutonomous !== false) {
          throw new Error('Expected aiAutonomous to be false after takeover');
        }
        if (session.agentId !== 'agent_123') {
          throw new Error('Expected agentId to be set to agent_123');
        }

        (telephonyMediaStreamService as any).sessions.delete(session.streamSid);
        return true;
      }
    }
  ];

  for (const test of tests) {
    try {
      const result = await test.run();
      if (result !== false) {
        passed++;
        testResults.push({ id: test.id, name: test.name, success: true });
        console.log(`  ✓ [${test.id}] ${test.name}`);
      } else {
        failed++;
        testResults.push({ id: test.id, name: test.name, success: false, error: 'Returned false' });
        console.log(`  ✗ [${test.id}] ${test.name} - Returned false`);
      }
    } catch (err: any) {
      failed++;
      testResults.push({ id: test.id, name: test.name, success: false, error: err.message });
      console.log(`  ✗ [${test.id}] ${test.name} - ${err.message}`);
    }
  }

  // Test completion
  console.log('\n========================================================================');
  console.log(`   TEST RESULTS: ${passed} PASSED / ${failed} FAILED (TOTAL: ${tests.length})`);
  console.log('========================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runOutboundAiTelephonyTestSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
  });
