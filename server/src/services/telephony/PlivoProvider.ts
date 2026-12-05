import crypto from 'node:crypto';
import {
  ITelephonyProvider,
  OutboundCallRequest,
  OutboundCallResult,
  CallStatusUpdate,
  TelephonyProviderStatus,
  TelephonyPricingProfile,
  CallLifecycleStatus
} from './types.js';

export const PLIVO_PRICING: TelephonyPricingProfile = {
  ratePerMinInr: 0.38,
  rateDisplay: '~₹0.38/min',
  costPerHourInr: 22.8,
  costPerHourDisplay: '~₹22.80 / hour',
  audioStreamingFree: true,
  audioStreamingCostPerMinInr: 0,
  audioStreamingDisplay: 'Audio streaming is free',
  fixedCostsDisplay: '+ ~₹200/month per Indian number + 18% GST (Audio streaming is free)',
  gstPercent: 18
};

/**
 * Plivo Telephony Provider for India & Global PSTN + Free Bidirectional Audio Streaming
 *
 * Outbound Call API: POST https://api.plivo.com/v1/Account/<auth_id>/Call/
 * Audio Streaming XML: <Response><Stream bidirectional="true" ...>wss://.../media-stream?provider=plivo...</Stream></Response>
 */
export class PlivoTelephonyProvider implements ITelephonyProvider {
  public readonly name = 'plivo';
  public readonly displayName = 'Plivo (India PSTN + Free Audio Stream)';

  private get authId(): string {
    return process.env.PLIVO_AUTH_ID?.trim() || '';
  }

  private get authToken(): string {
    return process.env.PLIVO_AUTH_TOKEN?.trim() || '';
  }

  private get callerId(): string {
    return process.env.PLIVO_CALLER_ID?.trim() || process.env.PLIVO_PHONE_NUMBER?.trim() || '';
  }

  public get hasApiCredentials(): boolean {
    return !!(
      this.authId &&
      this.authToken &&
      !this.authId.includes('your_') &&
      !this.authToken.includes('your_')
    );
  }

  public isConfigured(): boolean {
    return !!(this.hasApiCredentials && this.callerId);
  }

  private getAuthHeader(): string {
    return `Basic ${Buffer.from(`${this.authId}:${this.authToken}`).toString('base64')}`;
  }

  public getStatus(): TelephonyProviderStatus {
    const hasCreds = this.hasApiCredentials;
    const hasCaller = !!this.callerId;
    const configured = this.isConfigured();

    let message = 'Plivo is configured with free bidirectional audio streaming for Indian & global PSTN calls.';
    let apiAuth: 'connected' | 'failed' | 'unconfigured' = 'unconfigured';
    let accountStatus: 'active' | 'inactive' | 'trial' | 'unconfigured' = 'unconfigured';
    let realCalling: 'ready' | 'activation_required' | 'simulation_mode' = 'simulation_mode';

    if (hasCreds) {
      apiAuth = 'connected';
      accountStatus = 'active';
      if (!hasCaller) {
        message = 'Plivo credentials detected, but PLIVO_CALLER_ID / PLIVO_PHONE_NUMBER is missing in server/.env.';
        realCalling = 'activation_required';
      } else {
        realCalling = 'ready';
      }
    } else {
      const missing: string[] = [];
      if (!this.authId) missing.push('PLIVO_AUTH_ID');
      if (!this.authToken) missing.push('PLIVO_AUTH_TOKEN');
      if (!hasCaller) missing.push('PLIVO_CALLER_ID');
      message = `Plivo credentials missing in server/.env: ${missing.join(', ')}. Rate: ${PLIVO_PRICING.rateDisplay} (${PLIVO_PRICING.costPerHourDisplay}, free audio streaming).`;
    }

    return {
      configured,
      provider: this.name,
      displayName: this.displayName,
      callerId: this.callerId || undefined,
      supportsIndianPSTN: true,
      callerNameBranding: {
        requestedName: 'KAIRA Technologies',
        status: hasCaller ? 'approved' : 'pending',
        cNapSupported: true,
        explanation: 'Plivo supports Indian DID/virtual numbers (~₹200/month + 18% GST) with DLT compliance and zero per-minute audio streaming fee.'
      },
      hasCredentials: hasCreds,
      message,
      apiAuthentication: apiAuth,
      accountStatus,
      callerIdStatus: hasCaller ? 'configured' : 'missing',
      browserCallingStatus: 'not_enabled',
      realCallingStatus: realCalling,
      pricing: PLIVO_PRICING,
      details: {
        authIdConfigured: !!this.authId,
        callerIdConfigured: hasCaller,
        callingModel: 'plivo_rest_stream',
        audioStreamingFree: true
      }
    };
  }

  /**
   * Generates Plivo Answer XML for Bidirectional 8kHz mu-law AI Media Streaming
   */
  public generateStreamAnswerXml(params: {
    wsUrl: string;
    callId: string;
    language?: string;
    customerName?: string;
    statusCallbackUrl?: string;
  }): string {
    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const extraHeaders = [
      `callId=${params.callId}`,
      `language=${params.language || 'en'}`,
      `customerName=${params.customerName || 'Customer'}`,
      `provider=plivo`
    ].join(',');

    const sep = params.wsUrl.includes('?') ? '&' : '?';
    const fullWsUrl = `${params.wsUrl}${sep}provider=plivo&callId=${encodeURIComponent(params.callId)}&language=${encodeURIComponent(params.language || 'en')}&customerName=${encodeURIComponent(params.customerName || 'Customer')}`;
    const statusAttr = params.statusCallbackUrl ? ` statusCallbackUrl="${esc(params.statusCallbackUrl)}" statusCallbackMethod="POST"` : '';

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `  <Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000" streamTimeout="3600" extraHeaders="${esc(extraHeaders)}"${statusAttr}>${esc(fullWsUrl)}</Stream>`,
      '</Response>'
    ].join('\n');
  }

  /**
   * Initiates an outbound PSTN call via Plivo REST API with configurable answer_url
   */
  public async initiateOutboundCall(req: OutboundCallRequest): Promise<OutboundCallResult> {
    if (!this.hasApiCredentials) {
      return {
        success: false,
        providerCallId: '',
        providerName: this.name,
        status: 'failed',
        error: 'Plivo API credentials are not configured in server/.env. Set PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, and PLIVO_CALLER_ID.'
      };
    }

    if (!this.callerId) {
      return {
        success: false,
        providerCallId: '',
        providerName: this.name,
        status: 'failed',
        error: 'PLIVO_CALLER_ID or PLIVO_PHONE_NUMBER is not configured in server/.env.'
      };
    }

    const base = req.callbackBaseUrl.replace(/\/$/, '');
    const custom = req.customData || {};
    const answerUrl =
      custom.answerUrl ||
      `${base}/api/telephony/plivo/answer?callId=${encodeURIComponent(custom.callId || `plivo_${Date.now()}`)}&lang=${encodeURIComponent(custom.language || 'en')}&name=${encodeURIComponent(req.customerName || 'Customer')}`;
    const hangupUrl = `${base}/api/telephony/webhook/plivo`;
    const ringUrl = `${base}/api/telephony/webhook/plivo`;

    const endpoint = `https://api.plivo.com/v1/Account/${encodeURIComponent(this.authId)}/Call/`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: this.getAuthHeader(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: this.callerId.replace(/[^\d+]/g, ''),
          to: req.destinationNumber.replace(/[^\d+]/g, ''),
          answer_url: answerUrl,
          answer_method: 'POST',
          hangup_url: hangupUrl,
          hangup_method: 'POST',
          ring_url: ringUrl,
          ring_method: 'POST',
          ring_timeout: 30,
          time_limit: 3600
        })
      });

      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          success: false,
          providerCallId: '',
          providerName: this.name,
          status: 'failed',
          error: data?.error || data?.message || `HTTP ${response.status}: Failed to initiate Plivo call.`,
          details: data
        };
      }

      const callUuid = Array.isArray(data.request_uuid)
        ? data.request_uuid[0]
        : (data.request_uuid || data.call_uuid || `plivo_${Date.now()}`);

      return {
        success: true,
        providerCallId: callUuid,
        providerName: this.name,
        status: 'ringing',
        callerIdUsed: this.callerId,
        details: data
      };
    } catch (err: any) {
      return {
        success: false,
        providerCallId: '',
        providerName: this.name,
        status: 'failed',
        error: err?.message || 'Network error contacting Plivo API.'
      };
    }
  }

  public async terminateCall(providerCallId: string): Promise<{ success: boolean; error?: string }> {
    if (!this.isConfigured() || !providerCallId) {
      return { success: false, error: 'Cannot terminate Plivo call: Missing credentials or Call UUID.' };
    }

    const endpoint = `https://api.plivo.com/v1/Account/${encodeURIComponent(this.authId)}/Call/${encodeURIComponent(providerCallId)}/`;
    try {
      const response = await fetch(endpoint, {
        method: 'DELETE',
        headers: { Authorization: this.getAuthHeader() }
      });
      if (!response.ok && response.status !== 204 && response.status !== 404) {
        const errText = await response.text();
        return { success: false, error: `Plivo hangup error: ${errText}` };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Plivo hangup failed.' };
    }
  }

  public async handleStatusWebhook(payload: any): Promise<CallStatusUpdate | null> {
    const callUuid = payload.CallUUID || payload.RequestUUID || payload.ALegUUID;
    if (!callUuid) return null;

    const rawStatus = (payload.CallStatus || payload.Event || '').toLowerCase();
    let status: CallLifecycleStatus = 'initiated';
    let failureReason: string | undefined;

    switch (rawStatus) {
      case 'ringing':
      case 'startapp':
        status = 'ringing';
        break;
      case 'in-progress':
      case 'answer':
      case 'answered':
        status = 'active';
        break;
      case 'completed':
      case 'hangup':
        status = 'completed';
        break;
      case 'busy':
        status = 'busy';
        failureReason = 'Customer line busy';
        break;
      case 'no-answer':
      case 'timeout':
        status = 'no-answer';
        failureReason = 'Customer did not answer';
        break;
      case 'failed':
        status = 'failed';
        failureReason = payload.HangupCause || 'Plivo call routing failed';
        break;
      case 'cancel':
      case 'canceled':
        status = 'cancelled';
        failureReason = 'Call cancelled before answer';
        break;
      default:
        status = 'active';
    }

    const duration = parseInt(payload.Duration || payload.BillDuration || '0', 10);
    const recordingUrl = payload.RecordUrl || payload.RecordingUrl || undefined;

    return {
      providerCallId: callUuid,
      status,
      duration: isNaN(duration) ? 0 : duration,
      failureReason,
      recordingUrl,
      rawPayload: payload
    };
  }

  /**
   * Validates Plivo X-Plivo-Signature-V2 / V3 HMAC-SHA256 signature when present
   */
  public validateWebhookSignature(req: any): boolean {
    const authToken = this.authToken;
    const isProd = process.env.NODE_ENV === 'production';
    const sigV2 = (req.headers['x-plivo-signature-v2'] as string) || '';
    const nonce = (req.headers['x-plivo-signature-v2-nonce'] as string) || '';

    if (!sigV2) {
      return !isProd || !authToken;
    }
    if (!authToken) return false;

    try {
      const protocol = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:5000';
      const baseUrl = `${protocol}://${host}${req.originalUrl.split('?')[0]}`;
      const digest = crypto
        .createHmac('sha256', authToken)
        .update(`${baseUrl}${nonce}`)
        .digest('base64');
      return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(sigV2));
    } catch {
      return false;
    }
  }
}
