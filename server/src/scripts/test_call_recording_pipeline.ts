import fs from 'fs';
import path from 'path';
import { prisma } from '../db.js';
import { generateToken } from '../middleware/auth.js';

let passedTests = 0;
let failedTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passedTests++;
  } else {
    console.error(`  ❌ [FAIL] ${testName} ${detail ? `- ${detail}` : ''}`);
    failedTests++;
  }
}

// Generate a valid minimal RIFF/WAV audio buffer representing mixed customer & AI speech
function createTestAudioBuffer(durationSeconds: number = 3): Buffer {
  const sampleRate = 8000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = sampleRate * durationSeconds;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  // RIFF identifier
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);

  // fmt subchunk
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  buffer.writeUInt16LE(1, 20);  // AudioFormat (1 for PCM)
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);

  // data subchunk
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // Fill samples with mixed frequencies: 300Hz (customer vocal tract) + 800Hz (AI speech formant)
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const sampleCustomer = Math.sin(2 * Math.PI * 300 * t) * 0.4;
    const sampleAi = Math.sin(2 * Math.PI * 800 * t) * 0.4;
    const mixed = Math.max(-1, Math.min(1, sampleCustomer + sampleAi));
    const intSample = Math.floor(mixed * 32767);
    buffer.writeInt16LE(intSample, 44 + i * 2);
  }

  return buffer;
}

async function runTestSuite() {
  console.log('\n===============================================================');
  console.log('🎙️ KAIRA DUAL-VOICE CALL RECORDING PIPELINE TEST SUITE');
  console.log('===============================================================\n');

  const testCallId = `test_rec_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  let testCustomer: any = null;
  let customerToken = '';
  const BASE_URL = 'http://localhost:5000';

  try {
    // --------------------------------------------------------------------------
    // SETUP: Get or create test customer & auth token
    // --------------------------------------------------------------------------
    console.log('--- Phase 1: Test Authentication & Context Setup ---');
    testCustomer = await prisma.user.findFirst({ where: { role: 'customer' } });
    if (!testCustomer) {
      testCustomer = await prisma.user.create({
        data: {
          email: `test_customer_${Date.now()}@example.com`,
          name: 'Jane Customer',
          role: 'customer',
          status: 'active'
        }
      });
    }

    customerToken = generateToken({
      id: testCustomer.id,
      email: testCustomer.email,
      name: testCustomer.name,
      role: testCustomer.role
    });

    assert(Boolean(customerToken), 'Customer JWT authentication token generated successfully');

    // --------------------------------------------------------------------------
    // TEST 1: Consent Persistence Endpoint (/api/recordings/:callId/consent)
    // --------------------------------------------------------------------------
    console.log('\n--- Phase 2: Recording Consent Lifecycle ---');
    const consentRes = await fetch(`${BASE_URL}/api/recordings/${encodeURIComponent(testCallId)}/consent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ consentStatus: 'granted' })
    });

    const consentBody = await consentRes.json();
    assert(consentRes.ok, '1.1 Customer recording consent persisted successfully', `Status: ${consentRes.status}`);

    const callInDb = await prisma.callRecord.findUnique({ where: { callId: testCallId } });
    assert(Boolean(callInDb), '1.2 CallRecord created in database with valid callId');
    assert(callInDb?.customerId === testCustomer.id, '1.3 CallRecord correctly mapped to authenticated customer');

    // --------------------------------------------------------------------------
    // TEST 2: Dual-Voice Audio Upload Pipeline (/api/calls/:callId/recording)
    // --------------------------------------------------------------------------
    console.log('\n--- Phase 3: Mixed Customer + AI Audio Buffer Upload ---');
    const testAudio = createTestAudioBuffer(4); // 4 seconds of mixed audio
    const boundary = '----KairaTestBoundary' + Date.now();

    // Construct multipart/form-data payload with mixed audio buffer
    const preField = Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="duration"\r\n\r\n4\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="consentStatus"\r\n\r\ngranted\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="audio"; filename="${testCallId}.wav"\r\n` +
      `Content-Type: audio/wav\r\n\r\n`
    );
    const postField = Buffer.from(`\r\n--${boundary}--\r\n`);
    const multipartBody = Buffer.concat([preField, testAudio, postField]);

    const uploadRes = await fetch(`${BASE_URL}/api/calls/${encodeURIComponent(testCallId)}/recording`, {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${customerToken}`
      },
      body: multipartBody
    });

    assert(uploadRes.ok, '2.1 Mixed dual-voice recording uploaded successfully', `Status: ${uploadRes.status}`);
    const uploadJson = await uploadRes.json();
    assert(uploadJson.recordingUrl?.includes(testCallId), '2.2 Upload returns valid recordingUrl endpoint', uploadJson.recordingUrl);

    // Verify DB update
    const updatedCall = await prisma.callRecord.findUnique({ where: { callId: testCallId } });
    assert(updatedCall?.recordingStatus === 'completed', '2.3 CallRecord recordingStatus updated to completed');
    assert(updatedCall?.recordingDuration === 4, '2.4 CallRecord recordingDuration matches uploaded duration (4s)');
    assert(Boolean(updatedCall?.recordingUrl), '2.5 CallRecord recordingUrl persisted to database');

    const recordingEntry = await prisma.callRecording.findFirst({ where: { callRecordId: updatedCall!.id } });
    assert(Boolean(recordingEntry), '2.6 CallRecording model upserted with recording metadata');
    assert(recordingEntry?.consentStatus === 'granted', '2.7 CallRecording consentStatus recorded as granted');
    assert(Boolean(recordingEntry?.storagePath && fs.existsSync(recordingEntry.storagePath)), '2.8 Audio file exists on disk at storagePath');

    // --------------------------------------------------------------------------
    // TEST 3: Audio Playback & Streaming Retrieval (/api/calls/:callId/recording)
    // --------------------------------------------------------------------------
    console.log('\n--- Phase 4: Call History Playback & Audio Streaming Verification ---');
    const streamRes = await fetch(`${BASE_URL}/api/calls/${encodeURIComponent(testCallId)}/recording`, {
      headers: {
        Authorization: `Bearer ${customerToken}`
      }
    });

    assert(streamRes.ok, '3.1 Playback stream endpoint returns HTTP 200 OK', `Status: ${streamRes.status}`);
    const contentType = streamRes.headers.get('content-type');
    assert(contentType?.includes('audio'), '3.2 Response Content-Type is audio stream', `Content-Type: ${contentType}`);

    const streamedBuffer = Buffer.from(await streamRes.arrayBuffer());
    assert(streamedBuffer.length === testAudio.length, '3.3 Streamed audio payload matches uploaded mixed audio length exactly', `Expected ${testAudio.length}, got ${streamedBuffer.length}`);

    // Test HTTP 206 Partial Content range requests (critical for audio player seeking)
    const rangeRes = await fetch(`${BASE_URL}/api/calls/${encodeURIComponent(testCallId)}/recording`, {
      headers: {
        Authorization: `Bearer ${customerToken}`,
        Range: 'bytes=0-1023'
      }
    });

    assert(rangeRes.status === 206, '3.4 Audio playback supports HTTP 206 Range requests for seeking', `Status: ${rangeRes.status}`);
    const rangeContentRange = rangeRes.headers.get('content-range');
    assert(rangeContentRange?.includes('bytes 0-1023'), '3.5 Content-Range header returns correct byte range for seek slider');

    // --------------------------------------------------------------------------
    // TEST 4: Recording Download Attachment
    // --------------------------------------------------------------------------
    console.log('\n--- Phase 5: Recording Download Verification ---');
    const downloadRes = await fetch(`${BASE_URL}/api/calls/${encodeURIComponent(testCallId)}/recording?download=true`, {
      headers: {
        Authorization: `Bearer ${customerToken}`
      }
    });

    assert(downloadRes.ok, '4.1 Download endpoint returns HTTP 200 OK');
    const contentDisposition = downloadRes.headers.get('content-disposition');
    assert(contentDisposition?.includes('attachment'), '4.2 Content-Disposition correctly set to attachment');
    assert(contentDisposition?.includes(`KAIRA-Recording-${testCallId}`), '4.3 Download filename includes call identifier');

    // --------------------------------------------------------------------------
    // TEST 5: Call History Metadata Persistence Across Sessions
    // --------------------------------------------------------------------------
    console.log('\n--- Phase 6: Call History Retrieval & Persistence ---');
    const historyRes = await fetch(`${BASE_URL}/api/calls/my-history?_t=${Date.now()}`, {
      headers: {
        Authorization: `Bearer ${customerToken}`
      }
    });

    assert(historyRes.ok, '5.1 Call History endpoint returns HTTP 200 OK');
    const historyData = await historyRes.json();
    const callsList = historyData.calls || historyData || [];
    const foundCall = Array.isArray(callsList) ? callsList.find((c: any) => c.callId === testCallId) : null;

    assert(Boolean(foundCall), '5.2 Completed call found in Customer Call History');
    assert(foundCall?.recordingStatus === 'completed', '5.3 Call history shows recordingStatus as completed');
    assert(Boolean(foundCall?.recordingUrl), '5.4 Call history contains active playback recordingUrl for Listen button');

  } catch (err: any) {
    console.error('💥 Test execution error:', err);
    failedTests++;
  } finally {
    // Cleanup test artifacts
    console.log('\n--- Phase 7: Test Cleanup ---');
    try {
      const call = await prisma.callRecord.findUnique({ where: { callId: testCallId } });
      if (call) {
        const recording = await prisma.callRecording.findFirst({ where: { callRecordId: call.id } });
        if (recording?.storagePath && fs.existsSync(recording.storagePath)) {
          fs.unlinkSync(recording.storagePath);
          console.log('  🧹 Cleaned up temporary test recording file from disk');
        }
        await prisma.callRecording.deleteMany({ where: { callRecordId: call.id } });
        await prisma.callRecord.delete({ where: { id: call.id } });
        console.log('  🧹 Cleaned up temporary test call records from database');
      }
    } catch (cleanupErr) {
      console.warn('Cleanup warning:', cleanupErr);
    }
  }

  console.log('\n===============================================================');
  console.log(`📊 TEST SUITE SUMMARY: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('===============================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runTestSuite();
