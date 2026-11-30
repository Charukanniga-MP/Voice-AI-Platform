import dotenv from 'dotenv';
dotenv.config();

import twilio from 'twilio';
import { telephonyService } from '../services/telephony.js';
import { validateAndNormalizePhoneNumber, isNumberInTestAllowlist, AUTHORIZED_TEST_NUMBERS } from '../utils/phoneValidation.js';

async function diagnose() {
  console.log('========================================================================');
  console.log('   KAIRA OUTBOUND TELEPHONY & TWILIO DIAGNOSTIC REPORT                 ');
  console.log('========================================================================\n');

  // 1. Environment & Telephony Provider
  const telephonyProvider = process.env.TELEPHONY_PROVIDER || '(not set - defaults to exotel/mock)';
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const callerId = process.env.TWILIO_CALLER_ID?.trim() || process.env.TWILIO_PHONE_NUMBER?.trim();
  const ngrokUrl = process.env.NGROK_URL?.trim();
  const publicBaseUrl = process.env.PUBLIC_BASE_URL?.trim();
  const webhookUrl = process.env.WEBHOOK_URL?.trim() || process.env.PUBLIC_URL?.trim();
  const publicTunnel = ngrokUrl || publicBaseUrl || webhookUrl;

  console.log('1. ENVIRONMENT CONFIGURATION:');
  console.log(`   TELEPHONY_PROVIDER:       ${telephonyProvider}`);
  console.log(`   TWILIO_ACCOUNT_SID:       ${accountSid ? (accountSid.slice(0, 6) + '...' + accountSid.slice(-4)) : 'MISSING / NOT SET'}`);
  console.log(`   TWILIO_AUTH_TOKEN:        ${authToken ? ('***' + authToken.slice(-4)) : 'MISSING / NOT SET'}`);
  console.log(`   TWILIO_CALLER_ID:         ${callerId || 'MISSING / NOT SET'}`);
  console.log(`   PUBLIC WEBHOOK / TUNNEL:  ${publicTunnel || 'MISSING / NOT SET (will default to localhost:5000)'}`);
  console.log(`   DEEPGRAM_API_KEY:         ${process.env.DEEPGRAM_API_KEY ? 'Configured' : 'MISSING (Live STT fallback active)'}`);
  console.log(`   ELEVENLABS_API_KEY:       ${process.env.ELEVENLABS_API_KEY ? 'Configured' : 'MISSING (Google TTS fallback active)'}`);
  console.log();

  // 2. Active Provider Status
  const status = telephonyService.getStatus();
  console.log('2. ACTIVE TELEPHONY PROVIDER STATUS:');
  console.log(`   Active Provider:          ${status.provider} (${status.displayName})`);
  console.log(`   Configured:               ${status.configured}`);
  console.log(`   Caller ID:                ${status.callerId || 'None'}`);
  console.log(`   Status Message:           ${status.message}`);
  console.log();

  // 3. Twilio Account Verification
  console.log('3. TWILIO API CREDENTIALS VERIFICATION:');
  if (!accountSid || !authToken) {
    console.log('   ❌ Result: Twilio credentials are NOT configured in server/.env.');
    console.log('   Root cause: When an agent clicks "Call", the server has no Twilio API credentials to place PSTN calls.');
  } else if (!accountSid.startsWith('AC')) {
    console.log(`   ❌ Result: TWILIO_ACCOUNT_SID does not start with "AC" (current: "${accountSid.slice(0, 6)}").`);
  } else {
    try {
      const client = twilio(accountSid, authToken);
      const account = await client.api.accounts(accountSid).fetch();
      console.log(`   ✅ Twilio Authentication Successful!`);
      console.log(`   Account Name:   ${account.friendlyName}`);
      console.log(`   Account Status: ${account.status}`);
      console.log(`   Account Type:   ${account.type}`);
    } catch (err: any) {
      console.log(`   ❌ Twilio API Authentication Failed: ${err.message} (Code: ${err.code || 'N/A'})`);
    }
  }
  console.log();

  // 4. Test Allowlist and Phone Validation
  console.log('4. PHONE NUMBER VALIDATION & PERMISSIONS:');
  const sampleNumbers = [
    { num: '6382472844', code: '+91', name: 'Mentor Line 1' },
    { num: '9489586450', code: '+91', name: 'Line 2' },
    { num: '+12025550143', code: '+1', name: 'US Number' },
    { num: '12345', code: '+91', name: 'Invalid Number' }
  ];

  for (const s of sampleNumbers) {
    const val = validateAndNormalizePhoneNumber(s.num, s.code);
    const allowlisted = val.normalizedNumber ? isNumberInTestAllowlist(val.normalizedNumber) : false;
    console.log(`   [${s.name}] ${s.num} (${s.code}): Valid=${val.isValid}, Normalized=${val.normalizedNumber || 'N/A'}, Allowlisted=${allowlisted}`);
  }
  console.log();

  // 5. Webhook Reachability Analysis
  console.log('5. TWILIO VOICE WEBHOOK & MEDIA STREAMS REACHABILITY:');
  const effectiveBase = ngrokUrl || webhookUrl || 'http://localhost:5000';
  const isLocalhost = effectiveBase.includes('localhost') || effectiveBase.includes('127.0.0.1');
  if (isLocalhost) {
    console.log(`   ⚠️ Webhook URL is set to localhost (${effectiveBase}).`);
    console.log('   CRITICAL NOTE: Twilio cloud servers cannot deliver webhooks to localhost without a public HTTPS tunnel (e.g., ngrok, Cloudflare Tunnel, or a public server IP/domain).');
    console.log('   Twilio will fail with HTTP 11200 retrieval error when calling customer if url is localhost.');
  } else {
    console.log(`   ✅ Webhook URL is set to a public endpoint: ${effectiveBase}`);
  }

  console.log('\n========================================================================\n');
}

diagnose().catch(console.error);
