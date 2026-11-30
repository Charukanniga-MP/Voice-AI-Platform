import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext.js';
import { useLanguage } from '../context/LanguageContext.js';
import { getSocket, registerSocketUser } from '../services/socket.js';
import { telephonyVoiceManager, TelephonyCallState, ProviderStatusResponse } from '../services/telephonyVoice.js';
import { validateIndianMobile, maskPhoneDisplay, AUTHORIZED_TEST_NUMBERS } from '../utils/phoneValidation.js';
import { webrtcManager } from '../services/webrtc.js';
import { voiceService } from '../services/voice.js';
import { voiceOutputController } from '../services/voiceOutputController.js';
import { ringtoneService } from '../services/ringtone.js';
import { SupportTickets } from './SupportTickets.js';
import { FollowUpTasksManager } from '../components/FollowUpTasksManager.js';
import { CustomerProfileModal } from '../components/CustomerProfileModal.js';
import { CallIntelligenceModal } from '../components/CallIntelligenceModal.js';
import { CallQualityIndicator } from '../components/CallQualityIndicator.js';
import { AudioDeviceModal } from '../components/AudioDeviceModal.js';
import { audioDeviceManager } from '../services/audioDevice.js';
import { User, CallRecord, KnowledgeEntry, LanguageCode, SUPPORTED_LANGUAGES, KnowledgeCopilotSuggestion, KnowledgeCopilotSource } from '../types.js';
import {
  PhoneCall, PhoneOutgoing, PhoneOff, Mic, MicOff, Grid3X3, MoreHorizontal,
  Volume2, VolumeX, Clock, Search, BookOpen,
  Smartphone, AlertCircle, CheckCircle2, Radio, Info,
  Globe, Sparkles, MessageSquare, Pause, Play, Send, Copy, Users, Settings, ListTodo, Headphones,
  HeartPulse, Flame, Mail, Phone, ShieldAlert, RefreshCw, ArrowRight, Lightbulb, AlertTriangle,
  ThumbsUp, ThumbsDown, FileText, ExternalLink, ShieldCheck, Check, X, XCircle
} from 'lucide-react';
import { SentimentBadge } from '../components/SentimentBadge.js';
import { LiveSentimentCard } from '../components/LiveSentimentCard.js';
import { PostCallSentimentSummary } from '../components/PostCallSentimentSummary.js';
import { SentimentType } from '../types.js';

interface LogEntry {
  id: string;
  sender: 'system' | 'agent' | 'customer';
  senderName: string;
  text: string;
  translation?: string;
  timestamp: string;
}

interface IncomingCall {
  callId: string;
  callRecordId?: string;
  customerId?: string;
  customerName: string;
  customerEmail?: string;
  customerPhone: string;
  preferredLanguage: string;
  languageName: string;
  customerSocketId: string;
  startTime: number;
}

export const AgentDashboard: React.FC = () => {
  const { user, token } = useAuth();
  const { t, language } = useLanguage();



  // Navigation tab: 'ai_monitor' | 'incoming' | 'outgoing' | 'console' | 'history' | 'knowledge' | 'tickets' | 'tasks' | 'insights'
  const [activeTab, setActiveTab] = useState<'ai_monitor' | 'incoming' | 'outgoing' | 'console' | 'history' | 'knowledge' | 'tickets' | 'tasks' | 'insights'>('ai_monitor');

  // Conversation Insights State
  const [conversationInsights, setConversationInsights] = useState<any[]>([]);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insightsFilter, setInsightsFilter] = useState<'all' | 'resolved' | 'unresolved' | 'action_required'>('all');
  const [liveInsightsMap, setLiveInsightsMap] = useState<Record<string, any>>({});

  // Active AI Calls Real-Time Monitoring & Human Escalations (Module 10)
  const [activeAiCalls, setActiveAiCalls] = useState<Array<{
    callId: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    language: string;
    startTime: string;
    duration?: number;
    lastQuery?: string;
    lastAnswer?: string;
    latencyMs?: number;
    sentiment?: SentimentType;
  }>>([]);

  const [escalationAlert, setEscalationAlert] = useState<{
    transferId: string;
    callId: string;
    callRecordId: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    question: string;
    reason: string;
    duration: number;
    language: string;
  } | null>(null);

  // Customer Profile & Call Intelligence modals
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [selectedCallIdForIntel, setSelectedCallIdForIntel] = useState<string | null>(null);

  // Agent Availability & Supported Languages
  const [agentStatus, setAgentStatus] = useState<'available' | 'busy'>(
    (user?.agentStatus as 'available' | 'busy') || 'available'
  );

  // Incoming call state & ringing
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [incomingRingSec, setIncomingRingSec] = useState(0);

  // Live waiting queue count
  const [queueCount, setQueueCount] = useState<number>(0);

  // Telephony provider configuration status
  const [providerStatus, setProviderStatus] = useState<ProviderStatusResponse | null>(null);

  // ElevenLabs TTS provider configuration status
  const [ttsStatus, setTtsStatus] = useState<{
    activeProvider: string;
    isElevenLabsConfigured: boolean;
    elevenLabs?: { configured: boolean; model?: string; voiceId?: string; message?: string };
  } | null>(null);

  // Active call state (Supports both WebRTC incoming support calls and Outgoing PSTN calls)
  const [activeCall, setActiveCall] = useState<{
    callId: string;
    callRecordId?: string;
    customerName: string;
    customerEmail?: string;
    customerPhone: string;
    customerId?: string;
    preferredLanguage?: string;
    isIncomingSupport?: boolean;
    isAiCall?: boolean;
    state: TelephonyCallState | 'ringing' | 'connected' | 'on_hold';
    statusText: string;
  } | null>(null);

  const [callDuration, setCallDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [isKeypadOpen, setIsKeypadOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [dtmfInput, setDtmfInput] = useState('');
  const [lastEndedCall, setLastEndedCall] = useState<{ name: string; phone: string } | null>(null);
  const previousVolumeRef = useRef(1);
  const [isCallHeld, setIsCallHeld] = useState(false);
  const [callNotes, setCallNotes] = useState('');
  const [notesSaved, setNotesSaved] = useState(false);

  // Live logs / transcript
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [callError, setCallError] = useState<string | null>(null);
  const [showAudioDeviceModal, setShowAudioDeviceModal] = useState(false);


  // Sentiment Analysis State
  const [liveSentiment, setLiveSentiment] = useState<{
    sentiment: SentimentType;
    confidenceScore: number;
    reason: string;
    triggerText: string;
    requiresHumanAssistance: boolean;
  } | null>(null);

  const [assistanceAlert, setAssistanceAlert] = useState<{
    callId: string;
    customerName: string;
    customerPhone: string;
    reason: string;
    triggerText: string;
    priority: string;
  } | null>(null);


  // Embedded Knowledge Base Copilot
  const [copilotSearch, setCopilotSearch] = useState('');
  const [copilotSuggestion, setCopilotSuggestion] = useState<KnowledgeCopilotSuggestion | null>(null);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [copilotFeedbackStatus, setCopilotFeedbackStatus] = useState<Record<string, 'useful' | 'incorrect'>>({});
  const [selectedCopilotSource, setSelectedCopilotSource] = useState<KnowledgeCopilotSource | null>(null);
  const [copiedCopilot, setCopiedCopilot] = useState(false);

  // Outgoing calls: Customer list and search
  const [customers, setCustomers] = useState<User[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  // Direct manual dial input state & safety controls
  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [outboundAiLang, setOutboundAiLang] = useState<'en' | 'ta'>('en');
  const [showCallConfirmModal, setShowCallConfirmModal] = useState(false);
  const [pendingCall, setPendingCall] = useState<{ name: string; phone: string; customerId?: string } | null>(null);
  const [consentAcknowledged, setConsentAcknowledged] = useState(false);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  const [isDialing, setIsDialing] = useState(false);

  // Call history
  const [callHistory, setCallHistory] = useState<CallRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Knowledge Base tab search
  const [kbEntries, setKbEntries] = useState<KnowledgeEntry[]>([]);
  const [kbSearch, setKbSearch] = useState('');
  const [loadingKb, setLoadingKb] = useState(false);

  // Log auto-scroll (container only, never the window)
  const logEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (logEndRef.current?.parentElement) {
      logEndRef.current.parentElement.scrollTop = logEndRef.current.parentElement.scrollHeight;
    }
  }, [logs]);

  // Check telephony and voice provider status on load
  const checkStatus = async () => {
    const status = await telephonyVoiceManager.checkProviderStatus(token || undefined);
    setProviderStatus(status);
  };

  const checkTtsStatus = async () => {
    try {
      const res = await fetch('/api/voice/status');
      if (res.ok) {
        const data = await res.json();
        setTtsStatus(data);
      }
    } catch { }
  };

  useEffect(() => {
    checkStatus();
    checkTtsStatus();
  }, []);

  // Sync Agent Availability Toggle
  const handleToggleStatus = async () => {
    const nextStatus = agentStatus === 'available' ? 'busy' : 'available';
    setAgentStatus(nextStatus);

    const socket = getSocket();
    socket.emit('agent:status_toggle', { agentStatus: nextStatus });

    if (token) {
      try {
        await fetch('/api/auth/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ agentStatus: nextStatus })
        });
      } catch (err) {
        console.warn('Could not save agent status:', err);
      }
    }
  };

  // Incoming call ringing timer
  useEffect(() => {
    let interval: any;
    if (incomingCall) {
      interval = setInterval(() => {
        setIncomingRingSec(Math.floor((Date.now() - incomingCall.startTime) / 1000));
      }, 1000);
    } else {
      setIncomingRingSec(0);
    }
    return () => clearInterval(interval);
  }, [incomingCall]);

  // Live Call Duration timer (Unlimited duration)
  useEffect(() => {
    let timer: any;
    if (activeCall && (activeCall.state === 'connected' || activeCall.state === 'on_hold')) {
      timer = setInterval(() => setCallDuration(prev => prev + 1), 1000);
    }
    return () => clearInterval(timer);
  }, [activeCall]);

  // Outbound Call Cooldown Timer
  useEffect(() => {
    let timer: any;
    if (cooldownRemaining > 0) {
      timer = setInterval(() => setCooldownRemaining(prev => Math.max(0, prev - 1)), 1000);
    }
    return () => clearInterval(timer);
  }, [cooldownRemaining]);

  // Socket event listeners for incoming support calls and queue
  useEffect(() => {
    const socket = getSocket();

    // 1. Incoming Call Notification
    socket.on('agent:incoming_call', (data: IncomingCall) => {
      console.log('[Agent] Incoming call from customer:', data.customerName, data.preferredLanguage);
      setIncomingCall(data);
      // Play synthetic ringtone audio & trigger desktop notification
      ringtoneService.start(data.customerName);
    });

    // 2. Incoming Call Missed / Cancelled
    socket.on('agent:call_missed', (data: { callId: string }) => {
      if (incomingCall?.callId === data.callId) {
        ringtoneService.stop();
        setIncomingCall(null);
      }
    });

    // 3. Queue update
    socket.on('queue:status_updated', (data: { queueLength: number }) => {
      setQueueCount(data.queueLength || 0);
    });

    // 4. Live speech transcript relay (Multilingual with deduplication)
    const handleTranscriptEvent = (data: {
      sender: any;
      senderName: string;
      text: string;
      translation?: string;
      language?: string;
      timestamp?: string;
    }) => {
      if (!data || !data.text) return;
      setLogs(prev => {
        const isDuplicate = prev.some(l =>
          l.sender === data.sender &&
          l.text.trim().toLowerCase() === data.text.trim().toLowerCase()
        );
        if (isDuplicate) return prev;
        return [
          ...prev,
          {
            id: 'log_' + Date.now() + Math.random(),
            sender: data.sender,
            senderName: data.senderName,
            text: data.text,
            translation: data.translation,
            timestamp: new Date().toLocaleTimeString()
          }
        ];
      });
    };

    socket.on('call:live_transcript', handleTranscriptEvent);
    socket.on('call:transcript', handleTranscriptEvent);

    // 4b. AI Barge-in Interruption Indicator
    socket.on('call:barge_in', (data: { callId: string; reason?: string }) => {
      setLogs(prev => [
        ...prev,
        {
          id: 'barge_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: '⚡ Customer spoke: AI speech paused instantly (Barge-in active).',
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    // 5. AI Knowledge Base Answer Suggestion
    // 5. AI Knowledge Base Answer Suggestion & Copilot Recommendation
    const handleCopilotPayload = (data: any) => {
      setCopilotLoading(false);
      if (!data || !data.answer) return;
      setCopilotSuggestion({
        callId: data.callId || (activeCall ? activeCall.callId : ''),
        query: data.query || 'Customer inquiry',
        answer: data.answer,
        sources: Array.isArray(data.sources) ? data.sources : [],
        isGrounded: data.isGrounded !== false,
        confidence: typeof data.confidence === 'number' ? data.confidence : (data.isGrounded ? 0.92 : 0.2),
        isConflict: Boolean(data.isConflict),
        language: data.language || 'en',
        timestamp: data.timestamp || new Date()
      });
    };

    socket.on('call:kb_suggestion', handleCopilotPayload);
    socket.on('call:copilot_recommendation', handleCopilotPayload);

    // 6. Call ended by customer or system
    socket.on('call:ended', (data: { callId: string; duration?: number }) => {
      if (activeCall && activeCall.callId === data.callId) {
        cleanupActiveCall();
        fetchHistory();
      }
    });

    // 6b. Real-Time Telephony Provider Status Updates (Carrier events)
    socket.on('telephony:status_update', (data: any) => {
      telephonyVoiceManager.handleSocketStatusUpdate(data);
      setActiveCall(prev => {
        if (!prev) return null;
        if (prev.callId === data.callId || (prev as any).providerCallSid === data.providerCallSid) {
          const mappedState = data.status === 'active' ? 'connected' : data.status;
          return {
            ...prev,
            state: mappedState,
            statusText: data.status,
            failureReason: data.failureReason
          };
        }
        return prev;
      });

      if (['completed', 'ended', 'busy', 'no-answer', 'rejected', 'failed'].includes(data.status)) {
        if (data.failureReason) {
          setCallError(data.failureReason);
        }
        fetchHistory();
      }
    });


    // 7. Live Customer Sentiment Update
    const handleSentimentUpdate = (data: any) => {
      setLiveSentiment(data);
    };
    socket.on('call:sentiment_update', handleSentimentUpdate);

    // 8. Human Assistance Recommendation Alert
    const handleAssistanceAlert = (data: any) => {
      setAssistanceAlert(data);
    };
    socket.on('sentiment:assistance_alert', handleAssistanceAlert);

    // 9. Automatic call reconnection updates

    socket.on('call:reconnecting', (data: { callId: string; attempt: number; maxAttempts: number }) => {
      setLogs(prev => [
        ...prev,
        {
          id: 'recon_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `⚠️ Network connection interrupted. Attempting automatic reconnection (${data.attempt}/${data.maxAttempts})...`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    socket.on('call:reconnected', () => {
      setLogs(prev => [
        ...prev,
        {
          id: 'recon_ok_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `✅ Network connection restored. Voice stream resumed.`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    socket.on('call:reconnect_failed', (data: { reason: string }) => {
      setLogs(prev => [
        ...prev,
        {
          id: 'recon_fail_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `❌ Automatic reconnection failed: ${data.reason}.`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    socket.on('call:device_error', (data: { deviceType: string; status: string; userMessage?: string }) => {
      setLogs(prev => [
        ...prev,
        {
          id: 'dev_err_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: data.status === 'error' ? `⚠️ Customer ${data.userMessage || 'device error'}` : `✓ ${data.userMessage || 'device restored'}`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    socket.on('call:ai_fallback_triggered', (data: { serviceType: string; userMessage?: string }) => {
      setLogs(prev => [
        ...prev,
        {
          id: 'fallback_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `ℹ️ ${data.userMessage || 'AI fallback activated'}`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    });

    // 10. AI Voice Agent live monitoring and escalations (Module 10)
    const handleIncomingEscalation = (data: any) => {
      console.log('[Agent] Incoming escalation alert:', data);
      setEscalationAlert(data);
      ringtoneService.start(data.customerName);
    };

    const handleAiLiveMetrics = (data: {
      callId: string;
      customerName: string;
      query: string;
      answer: string;
      language: string;
      latencyMs: number;
      sentiment: SentimentType;
    }) => {
      setActiveAiCalls(prev => {
        const idx = prev.findIndex(c => c.callId === data.callId);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = {
            ...updated[idx],
            lastQuery: data.query,
            lastAnswer: data.answer,
            latencyMs: data.latencyMs,
            sentiment: data.sentiment,
            language: data.language
          };
          return updated;
        } else {
          return [
            {
              callId: data.callId,
              customerName: data.customerName,
              customerPhone: 'App Customer',
              language: data.language,
              startTime: new Date().toISOString(),
              lastQuery: data.query,
              lastAnswer: data.answer,
              latencyMs: data.latencyMs,
              sentiment: data.sentiment
            },
            ...prev
          ];
        }
      });
    };

    const handleAiCallStarted = (data: any) => {
      setActiveAiCalls(prev => [
        {
          callId: data.callId,
          customerName: data.customerName,
          customerPhone: data.customerPhone || 'App Customer',
          language: data.language || 'en',
          startTime: data.startTime || new Date().toISOString()
        },
        ...prev.filter(c => c.callId !== data.callId)
      ]);
    };

    const handleAiCallEnded = (data: any) => {
      setActiveAiCalls(prev => prev.filter(c => c.callId !== data.callId));
      setEscalationAlert(prev => (prev && prev.callId === data.callId ? null : prev));
    };

    const handleActiveAiCallsList = (data: any[]) => {
      if (Array.isArray(data)) {
        setActiveAiCalls(data.map((c: any) => ({
          callId: c.callId,
          customerName: c.customerName,
          customerPhone: c.customerPhone || 'App Customer',
          language: c.language || 'en',
          startTime: c.startTime,
          lastQuery: c.transcripts?.[1]?.text,
          lastAnswer: c.transcripts?.[0]?.text,
          latencyMs: c.avgLatency || 450,
          sentiment: c.sentiment || 'NEUTRAL'
        })));
      }
    };

    const handleLiveInsights = (data: any) => {
      if (data && data.callId) {
        setLiveInsightsMap(prev => ({
          ...prev,
          [data.callId]: data
        }));
      }
    };

    const handleIntelligenceReady = () => {
      fetchConversationInsights();
      fetchHistory();
    };

    const handleTransferAcceptedSuccess = (data: any) => {
      console.log('[Agent] Transfer accepted successfully:', data);
      if (data?.callId) {
        setActiveAiCalls(prev => prev.filter(c => c.callId !== data.callId));
      }
    };

    const handleTransferError = (data: { message: string }) => {
      console.error('[Agent] Transfer error:', data.message);
      setLogs(prev => [
        ...prev,
        {
          id: 'err_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `❌ Takeover notice: ${data.message}`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    };

    const handleTransferConnected = (data: any) => {
      console.log('[Agent] Transfer connected event confirmed:', data);
      setLogs(prev => [
        ...prev,
        {
          id: 'conn_ok_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `✅ Two-way voice link confirmed with customer.`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    };

    socket.on('call:live_insights', handleLiveInsights);
    socket.on('call:intelligence_ready', handleIntelligenceReady);
    socket.on('transfer:incoming', handleIncomingEscalation);
    socket.on('transfer:accepted_success', handleTransferAcceptedSuccess);
    socket.on('transfer:error', handleTransferError);
    socket.on('transfer:connected', handleTransferConnected);
    socket.on('ai_call:live_metrics', handleAiLiveMetrics);
    socket.on('ai_call:started', handleAiCallStarted);
    socket.on('ai_call:ended', handleAiCallEnded);
    socket.on('active_ai_calls:list', handleActiveAiCallsList);

    const handleCallbackRequested = (data: any) => {
      console.log('[Agent] Priority callback requested:', data);
      setLogs(prev => [
        ...prev,
        {
          id: 'cb_' + Date.now(),
          sender: 'system',
          senderName: 'System',
          text: `Priority callback requested by ${data.customerName || 'Customer'} (${data.phone || 'N/A'}). Reason: ${data.reason || 'Escalation'}. Ticket #${(data.ticketId || '').slice(-6).toUpperCase()}`,
          timestamp: new Date().toLocaleTimeString()
        }
      ]);
    };
    socket.on('callback:requested', handleCallbackRequested);

    // Initial query for active AI calls
    socket.emit('active_ai_calls:get');

    return () => {
      socket.off('callback:requested', handleCallbackRequested);
      socket.off('call:live_insights', handleLiveInsights);
      socket.off('call:intelligence_ready', handleIntelligenceReady);
      socket.off('agent:incoming_call');
      socket.off('agent:call_missed');
      socket.off('queue:status_updated');
      socket.off('call:live_transcript');
      socket.off('call:kb_suggestion', handleCopilotPayload);
      socket.off('call:copilot_recommendation', handleCopilotPayload);
      socket.off('call:ended');
      socket.off('call:sentiment_update', handleSentimentUpdate);
      socket.off('sentiment:assistance_alert', handleAssistanceAlert);
      socket.off('call:reconnecting');
      socket.off('call:reconnected');
      socket.off('call:reconnect_failed');
      socket.off('call:device_error');
      socket.off('call:ai_fallback_triggered');
      socket.off('transfer:incoming', handleIncomingEscalation);
      socket.off('transfer:accepted_success', handleTransferAcceptedSuccess);
      socket.off('transfer:error', handleTransferError);
      socket.off('transfer:connected', handleTransferConnected);
      socket.off('ai_call:live_metrics', handleAiLiveMetrics);
      socket.off('ai_call:started', handleAiCallStarted);
      socket.off('ai_call:ended', handleAiCallEnded);
      socket.off('active_ai_calls:list', handleActiveAiCallsList);
    };
  }, [incomingCall, activeCall]);

  // WebRTC Manager Callback Hooks
  useEffect(() => {
    webrtcManager.setCallbacks({
      onConnectionStateChange: (state: string) => {
        console.log('[Agent] WebRTC connection state changed:', state);
        if (state === 'connected') {
          setLogs(prev => [
            ...prev,
            {
              id: 'webrtc_conn_' + Date.now(),
              sender: 'system',
              senderName: 'System',
              text: `✅ Two-way WebRTC voice connection established with customer.`,
              timestamp: new Date().toLocaleTimeString()
            }
          ]);
        }
      },
      onReconnecting: (attempt, max) => {
        setLogs(prev => [
          ...prev,
          {
            id: 'webrtc_recon_' + Date.now(),
            sender: 'system',
            senderName: 'System',
            text: `⚠️ WebRTC audio link interrupted. Auto-reconnecting (${attempt}/${max})...`,
            timestamp: new Date().toLocaleTimeString()
          }
        ]);
      },
      onReconnected: () => {
        setLogs(prev => [
          ...prev,
          {
            id: 'webrtc_recon_ok_' + Date.now(),
            sender: 'system',
            senderName: 'System',
            text: `✅ WebRTC audio link re-established.`,
            timestamp: new Date().toLocaleTimeString()
          }
        ]);
      }
    });
  }, []);

  // Accept Incoming Customer Call
  const handleAcceptIncomingCall = async () => {
    if (!incomingCall) return;

    // Check microphone permission before accepting
    const hasMic = await audioDeviceManager.ensureMicrophoneAccess();
    if (!hasMic) {
      setShowAudioDeviceModal(true);
      return;
    }

    // Stop ringtone immediately
    ringtoneService.stop();
    webrtcManager.unlockAudio();

    const selectedCall = incomingCall;
    setIncomingCall(null);
    setLastEndedCall(null);
    setCallDuration(0);
    setIsMuted(false);
    setIsSpeakerOn(true);
    setIsKeypadOpen(false);
    setIsMoreOpen(false);
    setDtmfInput('');
    setIsCallHeld(false);
    setCallNotes('');
    setCopilotSuggestion(null);

    setActiveCall({
      callId: selectedCall.callId,
      callRecordId: selectedCall.callRecordId,
      customerName: selectedCall.customerName,
      customerEmail: selectedCall.customerEmail,
      customerPhone: selectedCall.customerPhone,
      customerId: selectedCall.customerId,
      preferredLanguage: selectedCall.preferredLanguage,
      isIncomingSupport: true,
      state: 'connected',
      statusText: `Connected with ${selectedCall.customerName} (${selectedCall.languageName})`
    });

    setLogs([
      {
        id: 'log_0',
        sender: 'system',
        senderName: 'System',
        text: `Call accepted by Support Specialist ${user?.name}. Language: ${selectedCall.languageName}. Two-way voice established.`,
        timestamp: new Date().toLocaleTimeString()
      }
    ]);

    setActiveTab('console');

    // Notify backend
    const socket = getSocket();
    socket.emit('agent:accept_call', {
      callId: selectedCall.callId,
      agentId: user?.id,
      agentName: user?.name
    });

    // Acquire microphone and start speech recognition
    try {
      await webrtcManager.getMicrophoneStream();
      voiceService.setLanguage('en'); // Agent speaks in English or selected language
      voiceService.startListening((text, isFinal) => {
        if (isFinal && text.trim()) {
          socket.emit('call:live_speech', {
            callId: selectedCall.callId,
            sender: 'agent',
            senderName: user?.name || 'Support Agent',
            text: text.trim(),
            language: 'en'
          });
        }
      });
    } catch (err) {
      console.error('Failed to access microphone for agent call:', err);
    }
  };

  // Reject Incoming Customer Call
  const handleRejectIncomingCall = () => {
    if (!incomingCall) return;

    ringtoneService.stop();
    const socket = getSocket();
    socket.emit('agent:reject_call', {
      callId: incomingCall.callId,
      agentId: user?.id,
      reason: 'Agent busy or rejected'
    });

    setIncomingCall(null);
  };

  // Take over active call during human escalation (Module 10)
  const handleTakeOverCall = async (esc: any) => {
    if (!esc) return;
    ringtoneService.stop();
    setEscalationAlert(null);

    const hasMic = await audioDeviceManager.ensureMicrophoneAccess();
    if (!hasMic) {
      setShowAudioDeviceModal(true);
      return;
    }

    webrtcManager.unlockAudio();
    voiceService.unlockAudio();

    // Immediately remove from Active AI Calls list so it doesn't show as unhandled AI call
    setActiveAiCalls(prev => prev.filter(c => c.callId !== esc.callId));

    setActiveCall({
      callId: esc.callId,
      callRecordId: esc.callRecordId,
      customerName: esc.customerName,
      customerPhone: esc.customerPhone || 'Direct App Call',
      customerId: esc.customerId,
      preferredLanguage: esc.language,
      isIncomingSupport: true,
      state: 'connected',
      statusText: `Speaking with ${esc.customerName} (Live Human Specialist Takeover)`
    });
    setLogs([
      {
        id: 't_' + Date.now(),
        sender: 'system',
        senderName: 'System',
        text: `Escalation accepted by Support Specialist ${user?.name}. Reason: ${esc.reason}. Customer question: "${esc.question}". Connecting two-way WebRTC voice...`,
        timestamp: new Date().toLocaleTimeString()
      }
    ]);
    setActiveTab('console');

    const socket = getSocket();
    socket.emit('call:join', { callId: esc.callId });
    socket.emit('transfer:accept', {
      transferId: esc.transferId,
      adminId: user?.id,
      adminName: user?.name
    });

    try {
      await webrtcManager.getMicrophoneStream();
      voiceService.setLanguage('en');
      voiceService.startListening((text, isFinal) => {
        if (isFinal && text.trim()) {
          socket.emit('call:live_speech', {
            callId: esc.callId,
            sender: 'agent',
            senderName: user?.name || 'Support Specialist',
            text: text.trim(),
            language: 'en'
          });
        }
      });
    } catch (err) {
      console.error('Failed accessing mic on call takeover:', err);
    }
  };

  // Reject incoming escalation transfer
  const handleRejectEscalation = (esc: any) => {
    if (!esc) return;
    ringtoneService.stop();
    const socket = getSocket();
    socket.emit('transfer:reject', {
      transferId: esc.transferId,
      adminId: user?.id,
      reason: 'Agent declined transfer'
    });
    setEscalationAlert(null);
  };

  // Toggle Hold / Resume
  const handleToggleHold = () => {
    if (!activeCall) return;
    const socket = getSocket();
    if (!isCallHeld) {
      setIsCallHeld(true);
      socket.emit('call:hold', { callId: activeCall.callId });
      addLog('system', 'Call placed on hold by Support Agent.');
    } else {
      setIsCallHeld(false);
      socket.emit('call:resume', { callId: activeCall.callId });
      addLog('system', 'Call resumed.');
    }
  };

  // Save Call Notes
  const handleSaveNotes = async () => {
    if (!activeCall) return;
    const socket = getSocket();
    socket.emit('call:save_notes', { callId: activeCall.callId, notes: callNotes });
    if (activeCall.callRecordId && token) {
      try {
        await fetch(`/api/calls/${activeCall.callRecordId}/notes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ notes: callNotes })
        });
      } catch (e) { }
    }
    setNotesSaved(true);
    setTimeout(() => setNotesSaved(false), 2000);
  };

  // Request AI Knowledge Base Answer Suggestion
  const handleRequestKbCopilot = async (queryText?: string) => {
    const query = (queryText || copilotSearch).trim();
    if (!query) return;

    setCopilotLoading(true);
    const targetLang = activeCall?.preferredLanguage || 'en';
    const callId = activeCall?.callId || 'copilot-agent';

    try {
      const socket = getSocket();
      if (socket && socket.connected) {
        socket.emit('call:request_kb_suggest', {
          callId,
          query,
          targetLanguage: targetLang
        });
      }

      // Also request via HTTP for instant deterministic fallback
      const res = await fetch('/api/knowledge/copilot/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          query,
          language: targetLang,
          callId
        })
      });

      if (res.ok) {
        const data = await res.json();
        setCopilotSuggestion({
          callId,
          query,
          answer: data.answer,
          sources: data.sources || [],
          isGrounded: data.isGrounded !== false,
          confidence: typeof data.confidence === 'number' ? data.confidence : 0.9,
          isConflict: Boolean(data.isConflict),
          language: targetLang,
          timestamp: new Date()
        });
      }
    } catch (err) {
      console.error('[Copilot] Query error:', err);
    } finally {
      setCopilotLoading(false);
    }
  };

  // Submit feedback on Copilot recommendation
  const handleCopilotFeedback = async (isUseful: boolean) => {
    if (!copilotSuggestion) return;
    const queryKey = copilotSuggestion.query;
    try {
      const socket = getSocket();
      if (socket && socket.connected) {
        socket.emit('copilot:feedback', {
          callId: activeCall?.callId || copilotSuggestion.callId,
          query: copilotSuggestion.query,
          answer: copilotSuggestion.answer,
          isUseful,
          notes: isUseful ? 'Agent marked grounded answer as helpful' : 'Agent marked answer as inaccurate or unhelpful'
        });
      }
      if (token) {
        await fetch('/api/knowledge/feedback', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            callId: activeCall?.callId || copilotSuggestion.callId,
            query: copilotSuggestion.query,
            answer: copilotSuggestion.answer,
            isUseful,
            notes: isUseful ? 'Agent marked grounded answer as helpful' : 'Agent marked answer as inaccurate or unhelpful'
          })
        });
      }
      setCopilotFeedbackStatus(prev => ({
        ...prev,
        [queryKey]: isUseful ? 'useful' : 'incorrect'
      }));
    } catch (err) {
      console.error('Failed to submit copilot feedback:', err);
    }
  };

  // Fetch customers
  const fetchCustomers = async () => {
    if (!token) return;
    setLoadingCustomers(true);
    try {
      const res = await fetch(`/api/customers?search=${encodeURIComponent(customerSearch)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) setCustomers(data.customers || []);
    } catch (err) {
      console.error('Failed to fetch customers:', err);
    } finally {
      setLoadingCustomers(false);
    }
  };

  // Fetch call history
  const fetchHistory = async () => {
    if (!token) return;
    setLoadingHistory(true);
    try {
      const res = await fetch('/api/calls', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) setCallHistory(data.calls || []);
    } catch (err) {
      console.error('Failed to fetch calls:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

  // Fetch Knowledge Base entries
  const fetchKnowledge = async () => {
    if (!token) return;
    setLoadingKb(true);
    try {
      const res = await fetch(`/api/knowledge?search=${encodeURIComponent(kbSearch)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) setKbEntries(data.entries || []);
    } catch (err) {
      console.error('Failed to fetch knowledge entries:', err);
    } finally {
      setLoadingKb(false);
    }
  };

  useEffect(() => {
    fetchCustomers();
  }, [token, customerSearch]);

  const fetchConversationInsights = async () => {
    if (!token) return;
    setLoadingInsights(true);
    try {
      const res = await fetch('/api/calls/conversation-insights', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setConversationInsights(data.insights || []);
      }
    } catch (err) {
      console.error('Failed to load conversation insights:', err);
    } finally {
      setLoadingInsights(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'history') fetchHistory();
    if (activeTab === 'knowledge') fetchKnowledge();
    if (activeTab === 'insights') fetchConversationInsights();
  }, [activeTab, kbSearch]);

  const addLog = (sender: 'system' | 'agent' | 'customer', text: string) => {
    setLogs(prev => [
      ...prev,
      {
        id: 'log_' + Date.now() + Math.random(),
        sender,
        senderName: sender === 'agent' ? (user?.name || 'Agent') : sender === 'customer' ? (activeCall?.customerName || 'Customer') : 'System',
        text,
        timestamp: new Date().toLocaleTimeString()
      }
    ]);
  };

  // Initiate Outbound Voice AI Call to customer's mobile phone
  const handleStartAiCall = async (targetName: string, targetPhone: string, customerId?: string, preferredLang: string = 'en') => {
    if (!targetPhone.trim()) {
      alert('Please provide a valid destination mobile phone number.');
      return;
    }

    const val = validateIndianMobile(targetPhone);
    if (!val.isValid || !val.normalizedNumber) {
      alert(val.error || 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setCallError(null);
    setLastEndedCall(null);
    setCallDuration(0);
    setIsMuted(false);
    setIsSpeakerOn(true);
    setIsKeypadOpen(false);
    setIsMoreOpen(false);
    setDtmfInput('');
    setIsCallHeld(false);
    setCallNotes('');

    const callInitId = 'pstn_ai_' + Date.now();
    setActiveCall({
      callId: callInitId,
      customerName: targetName,
      customerPhone: val.displayFormatted || val.normalizedNumber,
      customerId,
      preferredLanguage: preferredLang,
      isIncomingSupport: false,
      isAiCall: true,
      state: 'initiating',
      statusText: `Initiating KAIRA AI Voice Call to ${targetName} (${val.maskedNumber})...`
    });

    setLogs([
      {
        id: 'log_0',
        sender: 'system',
        senderName: 'System',
        text: `🤖 KAIRA Autonomous AI Voice Call dispatched to ${targetName} (${val.maskedNumber}) in ${preferredLang === 'ta' ? 'தமிழ் (Tamil)' : 'English'}. Powered by DeepSeek + Deepgram + ElevenLabs.`,
        timestamp: new Date().toLocaleTimeString()
      }
    ]);

    setActiveTab('console');

    try {
      const res = await fetch('/api/telephony/outbound-ai-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          customerId: customerId || null,
          customerName: targetName,
          customerPhone: val.normalizedNumber,
          language: preferredLang
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initiate AI call.');
      }

      setActiveCall(prev => prev ? {
        ...prev,
        callId: data.callId || prev.callId,
        callRecordId: data.callRecordId || data.callId,
        state: 'ringing',
        statusText: `Ringing ${targetName}'s phone (${val.maskedNumber})...`
      } : null);

      addLog('system', data.message || `Outbound AI call initiated via Twilio media streams.`);
    } catch (err: any) {
      setCallError(err.message || 'Error placing AI call');
      addLog('system', `Error: ${err.message}`);
    }
  };

  // Human Takeover of Active Outbound AI Call
  const handleTakeoverCall = async (callId: string) => {
    try {
      const res = await fetch('/api/telephony/takeover-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ callId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to take over call');

      setActiveCall(prev => prev ? {
        ...prev,
        isAiCall: false,
        statusText: 'Call taken over by Agent. AI autonomous mode paused.'
      } : null);
      addLog('system', 'Human Agent took over call from AI Voice Agent.');
    } catch (err: any) {
      alert(err.message || 'Error taking over call');
    }
  };

  // Safe Outbound Real Telephone Calling (PSTN)
  const promptConfirmCall = (targetName: string, targetPhone: string, customerId?: string) => {
    if (cooldownRemaining > 0) {
      alert(`Please wait ${cooldownRemaining}s before initiating another outbound call.`);
      return;
    }
    const val = validateIndianMobile(targetPhone);
    if (!val.isValid || !val.normalizedNumber) {
      alert(val.error || 'Please enter a valid 10-digit Indian mobile number.');
      return;
    }
    setPendingCall({ name: targetName || 'Customer', phone: val.normalizedNumber, customerId });
    setConsentAcknowledged(false);
    setShowCallConfirmModal(true);
  };

  const handleStartCall = (targetName: string, targetPhone: string, customerId?: string) => {
    promptConfirmCall(targetName, targetPhone, customerId);
  };

  const executeStartCall = async (targetName: string, targetPhone: string, customerId?: string) => {
    if (isDialing) return;
    setIsDialing(true);
    setCooldownRemaining(10);

    const status = await telephonyVoiceManager.checkProviderStatus(token || undefined);
    setProviderStatus(status);

    // Check microphone access before placing call
    const hasMic = await audioDeviceManager.ensureMicrophoneAccess();
    if (!hasMic) {
      setIsDialing(false);
      setShowAudioDeviceModal(true);
      return;
    }

    setCallError(null);
    setLastEndedCall(null);
    setCallDuration(0);
    setIsMuted(false);
    setIsSpeakerOn(true);
    setIsKeypadOpen(false);
    setIsMoreOpen(false);
    setDtmfInput('');
    setIsCallHeld(false);
    setCallNotes('');

    const callInitId = 'call_' + Date.now();
    setActiveCall({
      callId: callInitId,
      customerName: targetName,
      customerPhone: targetPhone,
      customerId,
      isIncomingSupport: false,
      state: 'initiating',
      statusText: `Initiating PSTN mobile call to ${targetName} (${maskPhoneDisplay(targetPhone)})...`
    });

    setLogs([
      {
        id: 'log_0',
        sender: 'system',
        senderName: 'System',
        text: `Support Agent ${user?.name || 'Agent'} is placing an outbound telephone call to ${targetName} (${maskPhoneDisplay(targetPhone)}) via ${status.displayName || 'PSTN'}.`,
        timestamp: new Date().toLocaleTimeString()
      }
    ]);

    setActiveTab('console');

    try {
      const result = await telephonyVoiceManager.makeCall(
        targetPhone,
        targetName,
        token || '',
        user?.id || '',
        {
          onStateChange: (state: TelephonyCallState, message?: string) => {
            if (['ended', 'busy', 'no-answer', 'rejected', 'failed'].includes(state)) {
              setLastEndedCall({ name: targetName, phone: maskPhoneDisplay(targetPhone) });
              setActiveCall(null);
            } else {
              setActiveCall(prev => prev ? { ...prev, state, statusText: message || state } : null);
            }
            if (message) addLog('system', message);
          },
          onError: (err: string) => {
            setCallError(err);
            addLog('system', `Telephony Error: ${err}`);
          },
          onDurationTick: (sec: number) => {
            setCallDuration(sec);
          }
        }
      );

      if (result.callId) {
        const finalCallId = result.callId;
        setActiveCall(prev => (prev ? { ...prev, callId: finalCallId } : null));
      }
    } catch (err: any) {
      setCallError(err.message || 'Call failed');
    } finally {
      setIsDialing(false);
    }
  };

  // End active call (Handles both WebRTC and Telephony)
  const handleEndCall = () => {
    if (!activeCall) return;

    if (activeCall.isIncomingSupport) {
      // WebRTC call
      const socket = getSocket();
      socket.emit('call:end', {
        callId: activeCall.callId,
        duration: callDuration,
        endedBy: 'agent',
        notes: callNotes
      });
      cleanupActiveCall();
    } else {
      // Twilio Telephony call
      telephonyVoiceManager.endCall();
      if (token) {
        fetch('/api/telephony/terminate-call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            callId: activeCall.callRecordId || activeCall.callId
          })
        }).catch(() => { });
        fetch('/api/telephony/end-call', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            callId: activeCall.callRecordId || activeCall.callId,
            duration: callDuration
          })
        }).catch(() => { });
      }
      cleanupActiveCall();
    }
    fetchHistory();
  };

  const cleanupActiveCall = () => {
    if (activeCall) setLastEndedCall({ name: activeCall.customerName, phone: activeCall.customerPhone });
    voiceService.stopListening();
    webrtcManager.endCall();
    setActiveCall(null);
    setIsCallHeld(false);
    setIsKeypadOpen(false);
    setIsMoreOpen(false);
    setCopilotSuggestion(null);
  };

  const handleToggleMute = () => {
    if (activeCall?.isIncomingSupport) {
      const muted = webrtcManager.toggleMute();
      setIsMuted(muted);
    } else {
      const muted = telephonyVoiceManager.toggleMute();
      setIsMuted(muted);
    }
  };

  const handleToggleSpeaker = () => {
    if (isSpeakerOn) {
      previousVolumeRef.current = volume > 0 ? volume : previousVolumeRef.current;
      setVolume(0);
      if (activeCall?.isIncomingSupport) webrtcManager.setVolume(0);
      else telephonyVoiceManager.setVolume(0);
      setIsSpeakerOn(false);
      return;
    }

    const restoredVolume = previousVolumeRef.current || 1;
    setVolume(restoredVolume);
    if (activeCall?.isIncomingSupport) webrtcManager.setVolume(restoredVolume);
    else telephonyVoiceManager.setVolume(restoredVolume);
    setIsSpeakerOn(true);
  };

  const handleSendDtmf = (digit: string) => {
    if (!activeCall || !/^[0-9*#]$/.test(digit)) return;
    if (activeCall.isIncomingSupport) webrtcManager.sendDigits(digit);
    else telephonyVoiceManager.sendDigits(digit);
    setDtmfInput(current => `${current}${digit}`.slice(-24));
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    setIsSpeakerOn(val > 0);
    if (val > 0) previousVolumeRef.current = val;
    voiceService.setVolume(val);
    voiceOutputController.setVolume(val);
    if (activeCall?.isIncomingSupport) {
      webrtcManager.setVolume(val);
    } else {
      telephonyVoiceManager.setVolume(val);
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-4 sm:space-y-6">
      {/* Incoming Call Notification Modal & Ringing Sound */}
      {incomingCall && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl max-w-md w-[calc(100vw-2rem)] sm:w-full p-5 sm:p-6 shadow-2xl border-2 border-indigo-500 animate-in fade-in zoom-in-95 duration-200 space-y-4 sm:space-y-5 text-center">
            {/* Ringing Visual */}
            <div className="relative w-16 h-16 sm:w-20 sm:h-20 mx-auto">
              <div className="absolute inset-0 rounded-full bg-indigo-500/20 animate-ping" />
              <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-tr from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-lg shadow-indigo-300">
                <PhoneCall className="w-8 h-8 sm:w-9 sm:h-9 animate-bounce" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-center gap-2 mb-1">
                <span className="px-3 py-1 rounded-full text-xs font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Incoming Customer Call ({incomingRingSec}s)
                </span>
              </div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-2">{incomingCall.customerName}</h3>
              <div className="mt-1.5 flex flex-col items-center gap-1">
                {incomingCall.customerEmail && (
                  <p className="text-xs text-slate-600 font-medium flex items-center justify-center gap-1.5 truncate max-w-xs">
                    <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{incomingCall.customerEmail}</span>
                  </p>
                )}
                <p className="text-xs text-slate-700 font-mono font-semibold flex items-center justify-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{incomingCall.customerPhone || 'Not provided'}</span>
                </p>
              </div>
            </div>

            {/* Language Badge */}
            <div className="p-3 sm:p-3.5 bg-blue-50/70 border border-blue-200 rounded-2xl flex items-center justify-between text-left">
              <div className="flex items-center gap-2.5">
                <Globe className="w-5 h-5 text-blue-600 shrink-0" />
                <div>
                  <div className="text-[10px] font-bold text-blue-600 uppercase tracking-wider">
                    Customer's Preferred Language
                  </div>
                  <div className="text-sm font-extrabold text-blue-950">
                    {incomingCall.languageName}
                  </div>
                </div>
              </div>
              <span className="px-2.5 py-1 bg-white text-blue-800 text-xs font-bold rounded-lg border border-blue-200">
                {incomingCall.preferredLanguage.toUpperCase()}
              </span>
            </div>

            {/* Accept / Reject Buttons */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                onClick={handleRejectIncomingCall}
                className="min-h-[44px] sm:min-h-[48px] py-3 px-4 rounded-2xl bg-slate-100 hover:bg-red-50 hover:text-red-600 hover:border-red-300 border border-slate-200 text-slate-700 font-bold text-xs active:scale-[0.97] transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <PhoneOff className="w-4 h-4 text-red-500" />
                Reject
              </button>

              <button
                onClick={handleAcceptIncomingCall}
                className="min-h-[44px] sm:min-h-[48px] py-3 px-4 rounded-2xl bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 text-white font-black text-xs shadow-lg shadow-emerald-500/25 active:scale-[0.97] transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <PhoneCall className="w-4 h-4" />
                Accept Call
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Live Escalation Alert Banner (Module 10) */}
      {escalationAlert && (
        <div className="bg-gradient-to-r from-amber-500/15 via-rose-500/15 to-amber-500/15 border-2 border-amber-400 rounded-3xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-lg animate-pulse">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-amber-300">
              <ShieldAlert className="w-6 h-6 animate-bounce" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-black text-amber-950">Customer Escalation Request (Live)</h3>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-600 text-white uppercase tracking-wider">
                  Human Needed
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-white text-slate-700 border border-amber-200">
                  Lang: {escalationAlert.language.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-amber-900 mt-1">
                <strong>{escalationAlert.customerName}</strong> ({escalationAlert.customerPhone}): "{escalationAlert.question}" — <em>{escalationAlert.reason}</em>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleTakeOverCall(escalationAlert)}
              className="min-h-[44px] px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 text-white rounded-xl text-xs font-black transition shadow-md shadow-emerald-500/25 active:scale-95 cursor-pointer flex items-center gap-2"
            >
              <PhoneCall className="w-4 h-4" />
              <span>Take Over Call Now</span>
            </button>
            <button
              type="button"
              onClick={() => handleRejectEscalation(escalationAlert)}
              className="min-h-[44px] px-4 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5"
            >
              <XCircle className="w-4 h-4" />
              <span>Decline / Reject</span>
            </button>
          </div>
        </div>
      )}

      {/* Real-Time Human Assistance Priority Warning Banner */}
      {assistanceAlert && (
        <div className="bg-rose-50 border-2 border-rose-300 rounded-3xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm animate-fadeIn">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-md shadow-rose-200">
              <Flame className="w-5 h-5 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-black text-rose-950">Customer May Require Human Assistance</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white uppercase tracking-wider">
                  Urgent Priority
                </span>
              </div>
              <p className="text-xs text-rose-800 mt-0.5">
                <strong>{assistanceAlert.customerName}</strong> ({assistanceAlert.customerPhone}): {assistanceAlert.reason}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('incoming');
                setAssistanceAlert(null);
              }}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
            >
              View Call Queue
            </button>
            <button
              type="button"
              onClick={() => setAssistanceAlert(null)}
              className="px-3 py-1.5 bg-white hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-xl text-xs font-semibold transition cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Top Header & Agent Status Bar */}
      <div className="bg-white p-4 sm:p-6 rounded-3xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">Support Agent Console</h1>
              {/* Agent Status Toggle */}
              <button
                onClick={handleToggleStatus}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer min-h-[36px] ${agentStatus === 'available'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                  }`}
                title="Click to toggle Available / Busy"
              >
                <span className={`w-2 h-2 rounded-full ${agentStatus === 'available' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                Status: {agentStatus === 'available' ? 'Available for Calls' : 'Busy / Break'}
              </button>

              {/* Waiting Queue Count Pill */}
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 min-h-[36px]">
                <Users className="w-3.5 h-3.5 text-blue-600" />
                Queue: {queueCount} Waiting
              </div>

              {/* Audio Device Settings Pill */}
              <button
                onClick={() => setShowAudioDeviceModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-all cursor-pointer min-h-[36px]"
                title="Microphone & Speaker Test / Device Selection"
              >
                <Settings className="w-3.5 h-3.5 text-slate-500" />
                <span>Audio Settings</span>
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Multilingual customer incoming voice calls, WebRTC audio, grounded KB copilot, and PSTN outbound dialer.
            </p>
          </div>

          {/* Navigation Tabs with Smooth Mobile Horizontal Scrolling */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200 text-xs font-semibold overflow-x-auto scrollbar-none w-full lg:w-auto">
            <button
              onClick={() => setActiveTab('ai_monitor')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'ai_monitor' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>{t('agent.tab_ai_monitor')}</span>
              {activeAiCalls.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500 text-white animate-pulse">
                  {activeAiCalls.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('outgoing')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer ${activeTab === 'outgoing' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              {t('agent.tab_outgoing')}
            </button>
            <button
              onClick={() => setActiveTab('console')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'console' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              {activeCall && (activeCall.state === 'connected' || activeCall.state === 'on_hold') && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              )}
              {t('agent.tab_console')} {activeCall && activeCall.state !== 'ended' ? '(Live)' : ''}
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer ${activeTab === 'history' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              {t('agent.tab_history')}
            </button>
            <button
              onClick={() => setActiveTab('knowledge')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'knowledge' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-600" />
              {t('agent.tab_knowledge')}
            </button>
            <button
              onClick={() => setActiveTab('tickets')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'tickets' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <MessageSquare className="w-3.5 h-3.5 text-purple-600" />
              {t('agent.tab_tickets')}
            </button>
            <button
              onClick={() => setActiveTab('tasks')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'tasks' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <ListTodo className="w-3.5 h-3.5 text-amber-600" />
              {t('agent.tab_tasks')}
            </button>
            <button
              onClick={() => setActiveTab('insights')}
              className={`shrink-0 whitespace-nowrap min-h-[36px] px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${activeTab === 'insights' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-purple-600" />
              {t('agent.tab_insights')}
            </button>
          </div>
        </div>
      </div>

      {/* 0. AI CALLS LIVE MONITOR & ESCALATIONS TAB (MODULE 10) */}
      {activeTab === 'ai_monitor' && (
        <div className="space-y-6">
          {/* Header & Status Card */}
          <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-purple-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
            <div className="absolute -right-10 -bottom-10 w-72 h-72 rounded-full bg-white/10 blur-2xl pointer-events-none" />
            <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-400/20 text-emerald-200 border border-emerald-400/30">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    AI Voice Dispatcher Online
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/20 text-white border border-white/20">
                    Human Escalation Specialist Role
                  </span>
                </div>
                <h2 className="text-2xl font-black tracking-tight">AI Voice Calls Live Monitoring Console</h2>
                <p className="text-xs text-indigo-100 leading-relaxed">
                  Incoming customer voice calls are answered automatically by the KAIRA Multilingual AI Voice Agent in under 1.2s. As an escalation specialist, you monitor real-time conversation telemetry, transcripts, and latency, stepping in whenever a customer requests human support.
                </p>
              </div>

              <div className="flex flex-row md:flex-col items-center md:items-end gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const socket = getSocket();
                    socket.emit('active_ai_calls:get');
                  }}
                  className="px-4 py-2 bg-white/10 hover:bg-white/20 border border-white/20 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Active Calls</span>
                </button>
              </div>
            </div>

            {/* Quick Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-white/10">
              <div className="bg-white/10 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[11px] text-indigo-200">Active AI Calls</span>
                <div className="text-xl font-black mt-0.5">{activeAiCalls.length}</div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[11px] text-indigo-200">Avg Response Latency</span>
                <div className="text-xl font-black text-emerald-300 mt-0.5">
                  {activeAiCalls.length > 0 && activeAiCalls[0]?.latencyMs ? `${activeAiCalls[0].latencyMs}ms` : '<1200ms'}
                </div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[11px] text-indigo-200">Supported Languages</span>
                <div className="text-xl font-black mt-0.5">Multiple Languages</div>
              </div>
              <div className="bg-white/10 backdrop-blur-xs p-3.5 rounded-2xl border border-white/10">
                <span className="text-[11px] text-indigo-200">Barge-in Support</span>
                <div className="text-xl font-black text-emerald-300 mt-0.5">Active</div>
              </div>
            </div>
          </div>

          {/* Active AI Calls List */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="w-5 h-5 text-indigo-600 animate-pulse" />
                <h3 className="text-base font-extrabold text-slate-900">
                  Live Multilingual AI Conversations ({activeAiCalls.length})
                </h3>
              </div>
              <span className="text-xs text-slate-400">Continuous 24/7 stream</span>
            </div>

            {activeAiCalls.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
                <div className="w-16 h-16 rounded-3xl bg-indigo-50 text-indigo-600 flex items-center justify-center shadow-inner">
                  <Sparkles className="w-8 h-8 animate-pulse" />
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-slate-800">No active AI calls right now</h4>
                  <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                    The KAIRA AI Voice Agent is standing by online. When customers initiate voice calls from the Customer Dashboard or mobile devices, their real-time transcript, sentiment, and voice latency will appear here instantly.
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {activeAiCalls.map((call) => {
                  const langMeta = SUPPORTED_LANGUAGES[call.language as LanguageCode] || SUPPORTED_LANGUAGES.en;
                  return (
                    <div
                      key={call.callId}
                      className="p-5 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-50/70 to-white space-y-3 shadow-xs hover:border-indigo-300 transition-all"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold text-xs">
                            {call.customerName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-xs font-black text-slate-900">{call.customerName}</div>
                            <div className="text-[11px] text-slate-400">{call.customerPhone}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {langMeta.name}
                          </span>
                          {call.latencyMs && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              ⚡ {call.latencyMs}ms
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Live conversation preview */}
                      <div className="p-3 rounded-xl bg-white border border-slate-200/80 space-y-1.5 text-xs">
                        {call.lastQuery && (
                          <div className="text-slate-600">
                            <span className="font-bold text-slate-800">Customer:</span> "{call.lastQuery}"
                          </div>
                        )}
                        {call.lastAnswer && (
                          <div className="text-indigo-900 font-medium pt-1 border-t border-slate-100">
                            <span className="font-bold text-indigo-700">KAIRA AI:</span> "{call.lastAnswer}"
                          </div>
                        )}
                        {!call.lastQuery && !call.lastAnswer && (
                          <div className="text-slate-400 italic">Conversation in progress...</div>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <div className="flex items-center gap-1.5">
                          {call.sentiment && <SentimentBadge sentiment={call.sentiment} />}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            handleTakeOverCall({
                              transferId: 'direct_takeover_' + call.callId,
                              callId: call.callId,
                              callRecordId: call.callId,
                              customerId: call.customerId,
                              customerName: call.customerName,
                              customerPhone: call.customerPhone,
                              language: call.language,
                              question: call.lastQuery || 'Agent monitoring intervention',
                              reason: 'Manual specialist takeover'
                            });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-2xs cursor-pointer flex items-center gap-1.5"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          <span>Take Over Call</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1. OUTGOING CALLS TAB */}
      {activeTab === 'outgoing' && (
        <div className="space-y-6">
          {/* Operation Status Bar: Calling Mode, Telephony Provider, and ElevenLabs Voice Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {/* 1. Calling Mode Indicator */}
            <div className={`p-4 rounded-2xl border flex items-center justify-between ${providerStatus?.provider === 'mock' || !providerStatus?.configured
              ? 'bg-amber-50/80 border-amber-200 text-amber-900'
              : 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
              }`}>
              <div className="flex items-center gap-2.5">
                <Radio className={`w-5 h-5 ${providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'text-amber-600 animate-pulse' : 'text-emerald-600'}`} />
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Operation Mode</div>
                  <div className="text-sm font-extrabold">
                    {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'DEMO / SIMULATION MODE' : 'REAL CALLING MODE'}
                  </div>
                </div>
              </div>
              <span className={`px-2.5 py-1 text-[10px] font-black rounded-lg uppercase tracking-wider ${providerStatus?.provider === 'mock' || !providerStatus?.configured
                ? 'bg-amber-200 text-amber-900 border border-amber-300'
                : 'bg-emerald-200 text-emerald-900 border border-emerald-300'
                }`}>
                {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'Simulation' : 'PSTN Live'}
              </span>
            </div>

            {/* 2. Telephony Provider Status */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Smartphone className="w-5 h-5 text-blue-600" />
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Telephony Provider</div>
                  <div className="text-sm font-bold text-slate-900">
                    {providerStatus?.displayName || 'Simulator (Mock)'}
                  </div>
                </div>
              </div>
              <span className={`px-2.5 py-1 text-[10px] font-bold rounded-lg ${providerStatus?.configured && providerStatus?.provider !== 'mock'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}>
                {providerStatus?.configured && providerStatus?.provider !== 'mock' ? 'Configured' : 'Simulator'}
              </span>
            </div>

            {/* 3. ElevenLabs Voice Status */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-indigo-600" />
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">AI Voice Synthesis</div>
                  <div className="text-sm font-bold text-slate-900">
                    {ttsStatus?.isElevenLabsConfigured ? 'ElevenLabs Multilingual v2' : 'Standard Speech Fallback'}
                  </div>
                </div>
              </div>
              <span className={`px-2.5 py-1 text-[10px] font-bold rounded-lg ${ttsStatus?.isElevenLabsConfigured
                ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}>
                {ttsStatus?.isElevenLabsConfigured ? 'Active (Sarah)' : 'Fallback'}
              </span>
            </div>
          </div>

          {/* Telephony Missing Credentials Alert if not configured for real calling */}
          {(providerStatus?.provider === 'mock' || !providerStatus?.hasCredentials || !providerStatus?.configured) && (
            <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-xs text-amber-950 flex items-start gap-3 shadow-xs">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-amber-900 text-sm">
                  {providerStatus?.provider === 'twilio'
                    ? (providerStatus?.hasCredentials ? 'Twilio API Connected • Phone Number Required' : 'Twilio Voice credentials are not configured.')
                    : providerStatus?.provider === 'exotel'
                      ? (providerStatus?.hasCredentials
                        ? 'Exotel API Connected (kairatechnologies1) • Outbound Virtual Number (ExoPhone) Required'
                        : 'Exotel Indian PSTN API credentials are not configured.')
                      : 'Real mobile calling is not configured. Company telephony credentials are required.'}
                </p>
                <p className="mt-1 text-amber-800 leading-relaxed">
                  {providerStatus?.provider === 'exotel' && providerStatus?.hasCredentials
                    ? 'Your Exotel API credentials are authenticated and active on the Singapore cluster (api.exotel.com). To place outbound PSTN calls, allocate an authorized ExoPhone Virtual Number in your Exotel console and set EXOTEL_CALLER_ID in server/.env.'
                    : 'KAIRA is currently running in DEMO MODE using the Telephony Simulator. Calls placed will simulate the complete call lifecycle, UI states, and CRM audit trail without placing real carrier charges or ringing physical phones.'}
                </p>
                <p className="mt-1 text-slate-600 font-mono text-[11px]">
                  {providerStatus?.provider === 'twilio'
                    ? 'To connect real mobile phones via Twilio, configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_CALLER_ID in server/.env.'
                    : providerStatus?.provider === 'exotel'
                      ? (providerStatus?.hasCredentials
                        ? 'Account Type: Prepaid Trial • KYC Status: Not Started • Calls route via two-legged PSTN (EXOTEL_AGENT_PHONE).'
                        : 'To connect real mobile phones via Exotel, configure EXOTEL_ACCOUNT_SID, EXOTEL_API_KEY, EXOTEL_API_TOKEN, and EXOTEL_CALLER_ID in server/.env.')
                      : 'To connect real mobile phones, set TELEPHONY_PROVIDER=exotel (or twilio) and configure credentials in server/.env.'}
                </p>
              </div>
            </div>
          )}

          {callError && (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm text-rose-900">
              <p className="font-bold">Telephony Notice</p>
              <p className="mt-1">{callError}</p>
            </div>
          )}
          {/* Real Outbound PSTN Calling Card */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-7 shadow-xs space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="p-2.5 bg-blue-50 text-blue-600 rounded-2xl">
                    <Smartphone className="w-5 h-5" />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      {providerStatus?.provider === 'mock' ? 'Simulated Mobile Calling (Demo Mode)' : 'Real Outbound Indian Mobile Calling (PSTN)'}
                      <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${providerStatus?.provider === 'mock' ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
                        {providerStatus?.displayName || 'Exotel (India PSTN Authorized)'}
                      </span>
                      {providerStatus?.provider === 'mock' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                          DEMO / SIMULATION
                        </span>
                      )}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {providerStatus?.provider === 'mock'
                        ? 'Simulates outbound cellular calls to demonstrate the complete call lifecycle, UI states, and CRM audit trail without carrier charges.'
                        : 'Dials customer mobile phones over legitimate PSTN telecom channels. Customer does not need website or browser open.'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Outbound Caller ID Display */}
              <div className="flex flex-col items-start sm:items-end text-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  {providerStatus?.configured && providerStatus?.callerId
                    ? 'Verified Outbound Caller ID'
                    : 'Outbound Caller ID (Unassigned)'}
                </span>
                <div className="flex items-center gap-1.5 font-mono font-bold text-slate-800 text-sm mt-0.5">
                  {providerStatus?.configured && providerStatus?.callerId ? (
                    <>
                      <PhoneCall className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{providerStatus.callerId}</span>
                    </>
                  ) : (
                    <>
                      <Info className="w-3.5 h-3.5 text-amber-600" />
                      <span className="text-slate-500 font-sans text-xs">No Verified CLI Assigned</span>
                    </>
                  )}
                </div>
                <span className="text-[10px] text-slate-400 mt-0.5">
                  {providerStatus?.configured && providerStatus?.callerId
                    ? 'ExoPhone Virtual Number • Registered Carrier CLI'
                    : 'Awaiting ExoPhone Allocation • KYC Required'}
                </span>
              </div>
            </div>

            {/* Provider Live Diagnostic Status Grid */}
            {providerStatus?.provider === 'exotel' && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-3.5 bg-slate-50/80 border border-slate-200/80 rounded-2xl text-xs">
                <div className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 shadow-2xs">
                  <span className="text-[10px] uppercase font-bold text-slate-400">API Authentication</span>
                  <span className={`font-semibold flex items-center gap-1.5 mt-1 text-xs ${providerStatus?.hasCredentials ? 'text-emerald-700' : 'text-rose-600'}`}>
                    <span className={`w-2 h-2 rounded-full ${providerStatus?.hasCredentials ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    {providerStatus?.hasCredentials ? 'Connected' : 'Failed'}
                  </span>
                </div>
                <div className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 shadow-2xs">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Exotel Account</span>
                  <span className="font-semibold flex items-center gap-1.5 mt-1 text-xs text-emerald-700">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Active (Trial)
                  </span>
                </div>
                <div className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 shadow-2xs">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Caller ID (ExoPhone)</span>
                  <span className={`font-semibold flex items-center gap-1.5 mt-1 text-xs ${providerStatus?.callerId ? 'text-emerald-700' : 'text-amber-700'}`}>
                    <span className={`w-2 h-2 rounded-full ${providerStatus?.callerId ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    {providerStatus?.callerId ? 'Configured' : 'Missing'}
                  </span>
                </div>
                <div className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 shadow-2xs">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Browser Calling</span>
                  <span className="font-semibold flex items-center gap-1.5 mt-1 text-xs text-slate-600">
                    <span className="w-2 h-2 rounded-full bg-slate-400" />
                    Not Enabled
                  </span>
                </div>
                <div className="flex flex-col p-2 bg-white rounded-xl border border-slate-100 shadow-2xs">
                  <span className="text-[10px] uppercase font-bold text-slate-400">Real Mobile Calling</span>
                  <span className={`font-semibold flex items-center gap-1.5 mt-1 text-xs ${providerStatus?.configured ? 'text-emerald-700' : 'text-amber-700'}`}>
                    <span className={`w-2 h-2 rounded-full ${providerStatus?.configured ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                    {providerStatus?.configured ? 'Ready' : 'Activation Required'}
                  </span>
                </div>
              </div>
            )}

            {/* Controlled Test Demonstration Numbers */}
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 uppercase tracking-wider">
                  <Radio className="w-3.5 h-3.5 text-blue-600 animate-pulse" />
                  Authorized Demonstration Numbers (Click to Load)
                </div>
                <span className="text-[11px] text-slate-500">Controlled testing allowlist</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                {AUTHORIZED_TEST_NUMBERS.map((item, idx) => {
                  const isSelected = manualPhone.replace(/\D/g, '').endsWith(item.raw);
                  return (
                    <button
                      key={item.raw}
                      type="button"
                      onClick={() => {
                        setManualPhone(item.raw);
                        setManualName(`Mentor Test Line ${idx + 1}`);
                      }}
                      className={`p-2.5 rounded-xl text-left transition-all border cursor-pointer ${isSelected
                        ? 'bg-blue-600 border-blue-600 text-white shadow-sm'
                        : 'bg-white hover:bg-slate-100/80 border-slate-200 text-slate-700'
                        }`}
                    >
                      <div className={`text-[10px] font-bold uppercase tracking-wider ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                        Line {idx + 1}
                      </div>
                      <div className={`text-xs font-mono font-bold mt-0.5 ${isSelected ? 'text-white' : 'text-slate-800'}`}>
                        {item.raw.slice(0, 5)} {item.raw.slice(5)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dialer Form Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  Recipient Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Mentor or Test Customer"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  Country Code
                </label>
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900 font-semibold"
                >
                  <option value="+91">🇮🇳 India (+91)</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  Indian Mobile Number (10 Digits)
                </label>
                <input
                  type="tel"
                  placeholder="e.g. 6382472844 or +916382472844"
                  value={manualPhone}
                  onChange={(e) => setManualPhone(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900 font-mono font-semibold"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-1">
                  AI Language
                </label>
                <select
                  value={outboundAiLang}
                  onChange={(e) => setOutboundAiLang(e.target.value as 'en' | 'ta')}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-purple-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20 text-slate-900 font-semibold"
                >
                  <option value="en">🇬🇧 English</option>
                  <option value="ta">🇮🇳 தமிழ் (Tamil)</option>
                </select>
              </div>

              <div className="sm:col-span-2 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStartAiCall(manualName.trim() || 'Customer', manualPhone.trim(), undefined, outboundAiLang)}
                  disabled={!manualPhone.trim() || isDialing || cooldownRemaining > 0 || Boolean(activeCall && activeCall.state === 'connected')}
                  className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-40 transition-colors shadow-xs cursor-pointer"
                  title="Initiates autonomous AI Voice Agent conversation with DeepSeek + Deepgram + ElevenLabs"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Start AI Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => promptConfirmCall(manualName.trim() || 'Mobile Customer', manualPhone.trim())}
                  disabled={!manualPhone.trim() || isDialing || cooldownRemaining > 0 || Boolean(activeCall && activeCall.state === 'connected')}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-40 transition-colors cursor-pointer"
                  title="Direct PSTN call between support agent and customer"
                >
                  <PhoneOutgoing className="w-3 h-3 text-blue-600" />
                  <span>Agent Direct</span>
                </button>
              </div>
            </div>

            {/* Real-time Phone Validation Feedback */}
            {manualPhone.trim() && (
              <div className="pt-1">
                {(() => {
                  const val = validateIndianMobile(manualPhone);
                  if (val.isValid) {
                    return (
                      <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Ready to call: <strong>{val.displayFormatted}</strong> ({val.maskedNumber})</span>
                      </div>
                    );
                  }
                  return (
                    <div className="flex items-center gap-2 text-xs text-rose-700 font-medium bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{val.error}</span>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Registered Customer Directory */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Registered Customer Directory</h2>
                <p className="text-xs text-slate-500">
                  Select a registered customer to place an outbound telephone call to their verified phone number.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search by name, email, phone..."
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900"
                />
              </div>
            </div>

            {loadingCustomers ? (
              <div className="py-8 text-center text-xs text-slate-500">Loading customers...</div>
            ) : customers.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">No registered customers found.</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {customers.map((c) => (
                  <div key={c.id} className="p-5 rounded-2xl border border-slate-200 hover:border-blue-300 transition-all bg-slate-50/50 hover:bg-white hover:shadow-md space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center font-bold text-sm">
                        {c.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-sm font-bold text-slate-900 truncate">{c.name}</h3>
                        <p className="text-[11px] text-slate-500 truncate">{c.email}</p>
                      </div>
                    </div>

                    <div className="text-xs space-y-1">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Phone:</span>
                        <span className="font-mono font-medium text-slate-900">{maskPhoneDisplay(c.phone)}</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Language:</span>
                        <span className="font-semibold text-indigo-700">
                          {SUPPORTED_LANGUAGES[(c.preferredLanguage as LanguageCode) || 'en']?.name || 'English'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        onClick={() => handleStartAiCall(c.name, c.phone || '', c.id, (c.preferredLanguage as any) === 'ta' ? 'ta' : 'en')}
                        disabled={!c.phone || isDialing || cooldownRemaining > 0 || Boolean(activeCall && activeCall.state === 'connected')}
                        className="py-2 px-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white font-bold text-[11px] flex items-center justify-center gap-1 shadow-xs transition-colors cursor-pointer"
                        title="Autonomous KAIRA Voice AI calls customer mobile"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        AI Voice Call
                      </button>
                      <button
                        onClick={() => promptConfirmCall(c.name, c.phone || '', c.id)}
                        disabled={!c.phone || isDialing || cooldownRemaining > 0 || Boolean(activeCall && activeCall.state === 'connected')}
                        className="py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 disabled:opacity-40 text-slate-800 font-bold text-[11px] flex items-center justify-center gap-1 transition-colors cursor-pointer"
                        title="Agent speaks directly to customer phone over PSTN"
                      >
                        <PhoneOutgoing className="w-3.5 h-3.5 text-blue-600" />
                        Agent Direct
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Test-Call Safety Confirmation Modal */}
          {showCallConfirmModal && pendingCall && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
              <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4 animate-in fade-in zoom-in-95 duration-200">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-blue-50 text-blue-600 rounded-2xl">
                    <PhoneCall className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'Confirm Simulated Outbound Call (Demo)' : 'Confirm Outbound PSTN Call'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {providerStatus?.provider === 'mock' || !providerStatus?.configured
                        ? `Simulator Mode (${providerStatus?.displayName || 'Mock Telephony'})`
                        : `Live Carrier Mobile Call via ${providerStatus?.displayName}`}
                    </p>
                  </div>
                </div>

                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80 space-y-2 text-xs">
                  <div className="flex justify-between py-1 border-b border-slate-200/60">
                    <span className="text-slate-500 font-medium">Customer:</span>
                    <span className="font-bold text-slate-900">{pendingCall.name}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/60">
                    <span className="text-slate-500 font-medium">Destination Number:</span>
                    <span className="font-mono font-bold text-slate-900">{maskPhoneDisplay(pendingCall.phone)}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200/60">
                    <span className="text-slate-500 font-medium">Caller Display:</span>
                    <span className="font-bold text-slate-900">
                      {providerStatus?.configured && providerStatus?.callerId
                        ? `KAIRA Agent (${providerStatus.callerId})`
                        : 'Unassigned (Simulation Sandbox)'}
                    </span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-slate-500 font-medium">Network Type:</span>
                    <span className={`font-bold ${providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'text-amber-700' : 'text-blue-700'}`}>
                      {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'Simulation Sandbox (Demo Mode)' : 'PSTN Mobile Telephony'}
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 text-amber-800">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'Demonstration Simulation Notice' : 'Demonstration Test Safety Rule'}
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {providerStatus?.provider === 'mock' || !providerStatus?.configured
                      ? 'Telephony Simulator is active. This demonstration runs the complete call lifecycle (Initiating -> Ringing -> Connected -> Hang Up) and database audit trail in simulation mode without incurring carrier fees or dialing a real telephone.'
                      : "The customer's normal mobile phone will ring over the telecom network without needing any browser or website open. Verify that the phone owner has explicitly agreed to receive this demonstration test call."}
                  </p>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={consentAcknowledged}
                    onChange={(e) => setConsentAcknowledged(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span className="font-medium leading-snug">
                    {providerStatus?.provider === 'mock' || !providerStatus?.configured
                      ? 'I acknowledge this is a simulation demonstration running on MockProvider.'
                      : 'I confirm the recipient has explicitly consented to receive this test call.'}
                  </span>
                </label>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCallConfirmModal(false);
                      setPendingCall(null);
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!consentAcknowledged || isDialing}
                    onClick={() => {
                      if (pendingCall) {
                        setShowCallConfirmModal(false);
                        executeStartCall(pendingCall.name, pendingCall.phone, pendingCall.customerId);
                      }
                    }}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <PhoneOutgoing className="w-3.5 h-3.5" />
                    {providerStatus?.provider === 'mock' || !providerStatus?.configured ? 'Start Simulated Call (Demo)' : 'Place PSTN Call'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. ACTIVE LIVE CALL CONSOLE TAB */}
      {activeTab === 'console' && (
        <div className="space-y-6">
          {!activeCall ? lastEndedCall ? (
            <div className="min-h-[70vh] rounded-[2rem] border border-blue-100 bg-gradient-to-b from-blue-50 via-sky-50 to-white p-8 flex flex-col items-center justify-center text-center">
              <span className="text-sm font-bold tracking-wide text-slate-500">Ended</span>
              <div className="mt-7 flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-5xl font-bold text-white shadow-xl shadow-blue-200">
                {lastEndedCall.name.charAt(0).toUpperCase()}
              </div>
              <h2 className="mt-5 text-3xl font-bold text-slate-900">{lastEndedCall.name}</h2>
              <p className="mt-2 text-base text-slate-500">{lastEndedCall.phone || 'Phone number unavailable'}</p>
              {callError && <p role="alert" className="mt-5 max-w-lg rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{callError}</p>}
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-4">
              <PhoneOff className="w-12 h-12 text-slate-300 mx-auto" />
              <h3 className="text-base font-bold text-slate-900">No Active Voice Call</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                When an incoming customer call is accepted, or an outbound telephone call is initiated, the live two-way audio session and copilot appear here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left 2 Cols: Main Voice Console & Transcripts */}
              <div className="lg:col-span-2 space-y-6">
                {/* Modern mobile-style live call screen */}
                <div className="relative min-h-[560px] overflow-hidden rounded-[2rem] border border-blue-100 bg-gradient-to-b from-[#eaf4ff] via-[#f3f8ff] to-white px-5 py-5 shadow-sm sm:px-8 sm:py-7">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <CallQualityIndicator isCallActive={!!activeCall && activeCall.state !== 'ended'} />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setShowAudioDeviceModal(true)}
                        className="flex items-center gap-2 rounded-full border border-blue-100 bg-white/80 px-3 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-white"
                        title="Configure audio devices"
                      >
                        <Settings className="h-4 w-4 text-blue-600" />
                        <span>Audio</span>
                      </button>
                      <div className="flex items-center gap-2 rounded-full border border-blue-100 bg-white/80 px-3 py-2 font-mono text-xs font-bold text-slate-700 shadow-sm">
                        <Clock className="h-4 w-4 text-blue-500" />
                        {formatDuration(callDuration)}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-h-[280px] flex-col items-center justify-center py-7 text-center">
                    <p className={`mb-6 text-sm font-semibold tracking-wide ${activeCall.state === 'connected' || activeCall.state === 'on_hold' ? 'text-emerald-700' : activeCall.state === 'ended' || activeCall.state === 'failed' ? 'text-slate-500' : 'text-blue-700'}`}>
                      {activeCall.state === 'ringing' ? 'Calling...'
                        : activeCall.state === 'connected' || activeCall.state === 'on_hold' ? 'Connected'
                          : activeCall.state === 'ended' || activeCall.state === 'failed' ? 'Ended'
                            : 'Connecting...'}
                    </p>
                    <div className="flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 text-5xl font-bold text-white shadow-xl shadow-blue-200 ring-8 ring-white/70 sm:h-32 sm:w-32">
                      {activeCall.customerName.charAt(0).toUpperCase()}
                    </div>
                    <h2 className="mt-6 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{activeCall.customerName}</h2>
                    <div className="mt-2 flex flex-col items-center gap-1">
                      {activeCall.customerEmail && (
                        <p className="text-sm font-medium text-slate-600 flex items-center justify-center gap-1.5">
                          <Mail className="w-4 h-4 text-slate-400" />
                          <span>{activeCall.customerEmail}</span>
                        </p>
                      )}
                      <p className="text-base font-semibold text-slate-700 font-mono flex items-center justify-center gap-1.5">
                        <Phone className="w-4 h-4 text-slate-400" />
                        <span>{activeCall.customerPhone || 'Phone number unavailable'}</span>
                      </p>
                    </div>
                    <span className={`mt-3 rounded-full border px-3.5 py-1 text-[11px] font-semibold flex items-center gap-1.5 ${activeCall.isAiCall
                      ? 'border-purple-300 bg-purple-50 text-purple-800'
                      : activeCall.isIncomingSupport
                        ? 'border-blue-100 bg-white/70 text-blue-700'
                        : providerStatus?.provider === 'mock'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      }`}>
                      {activeCall.isAiCall ? (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-purple-600 animate-pulse" />
                          <span>Outbound AI Voice Agent ({activeCall.preferredLanguage === 'ta' ? 'தமிழ்' : 'English'}) • DeepSeek + Deepgram + ElevenLabs</span>
                        </>
                      ) : activeCall.isIncomingSupport
                        ? 'Support call'
                        : providerStatus?.provider === 'mock'
                          ? 'PSTN Outbound Call (DEMO / SIMULATION)'
                          : 'PSTN Outbound Call (Live Carrier)'}
                    </span>
                    <div className="mt-7 flex h-12 items-center justify-center gap-1.5" aria-hidden="true">
                      {['animate-soundwave-1', 'animate-soundwave-2', 'animate-soundwave-3', 'animate-soundwave-4', 'animate-soundwave-5', 'animate-soundwave-2', 'animate-soundwave-4'].map((animation, index) => (
                        <span key={index} style={{ animationDelay: `${index * 90}ms` }} className={`w-1.5 rounded-full bg-emerald-500 ${animation}`} />
                      ))}
                    </div>
                  </div>

                  {(isKeypadOpen || isMoreOpen) && (
                    <div className="mx-auto mb-6 max-w-sm rounded-3xl border border-blue-100 bg-white/90 p-4 shadow-sm">
                      {isKeypadOpen ? (
                        <>
                          <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3">
                            <span className="text-xs font-semibold text-slate-500">Touch tones</span>
                            <span className="font-mono text-sm font-bold tracking-widest text-slate-800">{dtmfInput || ' '}</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map(digit => (
                              <button key={digit} onClick={() => handleSendDtmf(digit)} className="h-11 rounded-xl bg-blue-50 text-lg font-semibold text-blue-900 transition hover:bg-blue-100 active:scale-95">{digit}</button>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-wrap items-center justify-center gap-3">
                          <button onClick={handleToggleHold} className="flex items-center gap-2 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 transition hover:bg-amber-100">
                            {isCallHeld ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                            {isCallHeld ? 'Resume call' : 'Hold call'}
                          </button>
                          <button onClick={() => setShowAudioDeviceModal(true)} className="flex items-center gap-2 rounded-xl bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800 transition hover:bg-blue-100">
                            <Settings className="h-4 w-4" /> Audio devices
                          </button>
                          <label className="flex w-full items-center gap-3 px-2 pt-2 text-xs font-medium text-slate-600">
                            <VolumeX className="h-4 w-4" />
                            <input type="range" min="0" max="1" step="0.05" value={volume} onChange={handleVolumeChange} className="flex-1 accent-blue-600" />
                            <Volume2 className="h-4 w-4" />
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {isCallHeld && <p className="mb-4 text-center text-xs font-semibold text-amber-700">Call on hold</p>}

                  <div className="mx-auto flex max-w-md flex-col items-center gap-5">
                    <div className="grid w-full grid-cols-4 gap-2 sm:gap-4">
                      <button onClick={() => { setIsKeypadOpen(value => !value); setIsMoreOpen(false); }} className={`flex flex-col items-center gap-2 rounded-2xl py-2 text-xs font-medium transition ${isKeypadOpen ? 'text-blue-700' : 'text-slate-600 hover:text-blue-700'}`} aria-pressed={isKeypadOpen}>
                        <span className={`flex h-14 w-14 items-center justify-center rounded-full border shadow-sm transition ${isKeypadOpen ? 'border-blue-300 bg-blue-100 text-blue-700' : 'border-blue-100 bg-white text-slate-700 hover:bg-blue-50'}`}><Grid3X3 className="h-5 w-5" /></span>
                        Keypad
                      </button>
                      <button onClick={handleToggleMute} className={`flex flex-col items-center gap-2 rounded-2xl py-2 text-xs font-medium transition ${isMuted ? 'text-red-700' : 'text-slate-600 hover:text-blue-700'}`} aria-pressed={isMuted}>
                        <span className={`flex h-14 w-14 items-center justify-center rounded-full border shadow-sm transition ${isMuted ? 'border-red-200 bg-red-50 text-red-600' : 'border-blue-100 bg-white text-slate-700 hover:bg-blue-50'}`}>{isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}</span>
                        {isMuted ? 'Unmute' : 'Mute'}
                      </button>
                      <button onClick={handleToggleSpeaker} className={`flex flex-col items-center gap-2 rounded-2xl py-2 text-xs font-medium transition ${isSpeakerOn ? 'text-blue-700' : 'text-slate-600 hover:text-blue-700'}`} aria-pressed={isSpeakerOn}>
                        <span className={`flex h-14 w-14 items-center justify-center rounded-full border shadow-sm transition ${isSpeakerOn ? 'border-blue-300 bg-blue-100 text-blue-700' : 'border-blue-100 bg-white text-slate-500 hover:bg-blue-50'}`}>{isSpeakerOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}</span>
                        Speaker
                      </button>
                      <button onClick={() => { setIsMoreOpen(value => !value); setIsKeypadOpen(false); }} className={`flex flex-col items-center gap-2 rounded-2xl py-2 text-xs font-medium transition ${isMoreOpen ? 'text-blue-700' : 'text-slate-600 hover:text-blue-700'}`} aria-pressed={isMoreOpen}>
                        <span className={`flex h-14 w-14 items-center justify-center rounded-full border shadow-sm transition ${isMoreOpen ? 'border-blue-300 bg-blue-100 text-blue-700' : 'border-blue-100 bg-white text-slate-700 hover:bg-blue-50'}`}><MoreHorizontal className="h-5 w-5" /></span>
                        More
                      </button>
                    </div>
                    {activeCall.isAiCall && (
                      <div className="flex flex-col items-center gap-1.5 w-full">
                        <button
                          type="button"
                          onClick={() => handleTakeoverCall(activeCall.callId)}
                          className="w-full sm:w-auto px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md shadow-indigo-200 transition-all cursor-pointer"
                        >
                          <Headphones className="w-4 h-4" />
                          <span>Take Over Call (Handover to Human)</span>
                        </button>
                        <span className="text-[10px] text-slate-500 font-medium">Pauses autonomous AI conversation and connects human agent</span>
                      </div>
                    )}
                    <button onClick={handleEndCall} className="flex h-14 w-16 items-center justify-center rounded-full bg-red-600 text-white shadow-lg shadow-red-200 transition hover:bg-red-700 active:scale-95" aria-label="End call" title="End call">
                      <PhoneOff className="h-6 w-6" />
                    </button>
                  </div>
                </div>

                {/* Real-Time AI Customer Sentiment Indicator */}
                <LiveSentimentCard
                  sentiment={liveSentiment?.sentiment}
                  confidenceScore={liveSentiment?.confidenceScore}
                  reason={liveSentiment?.reason}
                  triggerText={liveSentiment?.triggerText}
                  requiresHumanAssistance={liveSentiment?.requiresHumanAssistance || Boolean(assistanceAlert && assistanceAlert.callId === activeCall.callId)}
                  canManageOverride={true}
                  onOverride={(status) => {
                    const socket = getSocket();
                    socket.emit('sentiment:override', { callId: activeCall.callId, status });
                    if (status === 'dismissed') {
                      setAssistanceAlert(null);
                    }
                  }}
                />

                {/* Live Multilingual Conversation Logs */}
                <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Live Conversation Transcript & Translations
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-400">{logs.length} messages</span>
                  </div>

                  <div className="bg-slate-50/70 rounded-2xl border border-slate-200 p-4 h-72 overflow-y-auto space-y-3">
                    {logs.map((log) => (
                      <div
                        key={log.id}
                        className={`flex flex-col ${log.sender === 'agent'
                          ? 'items-end'
                          : log.sender === 'system'
                            ? 'items-center'
                            : 'items-start'
                          }`}
                      >
                        {log.sender === 'system' ? (
                          <span className="px-3 py-1 bg-slate-200/60 text-slate-700 text-[11px] rounded-full font-medium my-0.5">
                            {log.text}
                          </span>
                        ) : (
                          <div className="max-w-[85%] space-y-1">
                            <span className="text-[10px] font-semibold text-slate-400 px-1 block">
                              {log.senderName} • {log.timestamp}
                            </span>
                            <div
                              className={`px-4 py-2.5 rounded-2xl text-xs leading-relaxed ${log.sender === 'agent'
                                ? 'bg-blue-600 text-white rounded-tr-xs shadow-xs'
                                : 'bg-white text-slate-900 border border-slate-200 rounded-tl-xs shadow-2xs'
                                }`}
                            >
                              <div>{log.text}</div>
                              {log.translation && (
                                <div className={`mt-1.5 pt-1.5 border-t text-[11px] font-normal italic ${log.sender === 'agent' ? 'border-blue-400/50 text-blue-100' : 'border-slate-100 text-indigo-600'
                                  }`}>
                                  Translated: {log.translation}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    <div ref={logEndRef} />
                  </div>
                </div>

                {/* Call Notes Area */}
                <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Agent Call Notes & Summary
                    </h3>
                    <button
                      onClick={handleSaveNotes}
                      className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold rounded-lg border border-indigo-200 transition-colors cursor-pointer"
                    >
                      {notesSaved ? 'Saved ✓' : 'Save Notes'}
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    placeholder="Enter customer call notes, inquiries discussed, resolution steps..."
                    value={callNotes}
                    onChange={(e) => setCallNotes(e.target.value)}
                    className="w-full p-3 text-xs bg-slate-50 border border-slate-200 rounded-2xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 text-slate-900"
                  />
                </div>
              </div>

              {/* Right 1 Col: Grounded Corporate Knowledge Base Copilot */}
              <div className="space-y-6">
                <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Approved Knowledge Base Copilot</h3>
                        <p className="text-[11px] text-slate-500">Grounded strictly in verified company documents</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Copilot Active</span>
                    </div>
                  </div>

                  {/* Search query input */}
                  <div className="space-y-2">
                    <input
                      type="text"
                      placeholder="Ask copilot or search product inquiry..."
                      value={copilotSearch}
                      onChange={(e) => setCopilotSearch(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleRequestKbCopilot()}
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 text-slate-900"
                    />
                    <button
                      onClick={() => handleRequestKbCopilot()}
                      disabled={copilotLoading || !copilotSearch.trim()}
                      className="w-full py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-xs"
                    >
                      {copilotLoading ? (
                        <div className="flex items-center gap-2">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Searching Knowledge Base...</span>
                        </div>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Get Grounded AI Answer</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Suggestion Card */}
                  {copilotSuggestion && (
                    <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-3">
                      {/* Customer Query */}
                      <div className="bg-white/90 p-2.5 rounded-xl border border-indigo-100/80 space-y-0.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Detected Customer Question
                        </span>
                        <p className="text-xs font-semibold text-slate-800">
                          "{copilotSuggestion.query}"
                        </p>
                      </div>

                      {/* Conflict Warning */}
                      {copilotSuggestion.isConflict && (
                        <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-amber-900 text-xs flex items-start gap-2 shadow-2xs">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <span className="font-bold">Conflicting Knowledge Detected</span>
                            <p className="text-[11px] text-amber-800 leading-tight">
                              Multiple documents have differing answers on this topic. Please inspect verified citations below.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Answer Header */}
                      <div className="flex items-center justify-between text-[11px] text-indigo-800 font-bold">
                        <div className="flex items-center gap-1.5">
                          {copilotSuggestion.confidence >= 0.8 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                              <ShieldCheck className="w-3 h-3 text-emerald-600" />
                              High Confidence ({Math.round(copilotSuggestion.confidence * 100)}%)
                            </span>
                          ) : copilotSuggestion.confidence >= 0.5 ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold border border-amber-200">
                              <Info className="w-3 h-3 text-amber-600" />
                              Medium Confidence ({Math.round(copilotSuggestion.confidence * 100)}%)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
                              <AlertCircle className="w-3 h-3 text-slate-500" />
                              Unverified
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-slate-400 font-mono">
                          <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-900 font-mono text-[10px] font-bold">
                            {(copilotSuggestion.language || 'en').toUpperCase()}
                          </span>
                          <span>
                            {new Date(copilotSuggestion.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                          </span>
                        </div>
                      </div>

                      {/* Answer Content */}
                      {copilotSuggestion.answer.includes("Information not found in the approved Knowledge Base") ? (
                        <div className="p-3 bg-slate-100 border border-slate-300 rounded-xl space-y-1">
                          <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs">
                            <Info className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Information Not in Approved Knowledge Base</span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed font-medium">
                            {copilotSuggestion.answer}
                          </p>
                          <p className="text-[10px] text-rose-600 font-semibold pt-1">
                            ⚠️ Strict Policy: Do not guess or invent contact details, pricing, or commitments.
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-800 leading-relaxed font-medium bg-white/80 p-3 rounded-xl border border-indigo-100">
                          {copilotSuggestion.answer}
                        </p>
                      )}

                      {/* Source references */}
                      {copilotSuggestion.sources.length > 0 && (
                        <div className="pt-2 border-t border-indigo-200/60 space-y-2">
                          <div className="flex items-center justify-between text-[10px] text-slate-500 font-bold">
                            <span>Verified Citations ({copilotSuggestion.sources.length})</span>
                            <span className="text-indigo-600">Official KAIRA Docs</span>
                          </div>
                          <div className="space-y-1.5 max-h-40 overflow-y-auto">
                            {copilotSuggestion.sources.map((s, idx) => (
                              <div
                                key={s.id || idx}
                                className="p-2 bg-white rounded-xl border border-indigo-100 text-[11px] space-y-1"
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-bold text-slate-800 truncate">
                                    {s.documentTitle || s.title}
                                  </span>
                                  <button
                                    onClick={() => setSelectedCopilotSource(s)}
                                    className="text-indigo-600 hover:text-indigo-800 text-[10px] font-bold flex items-center gap-0.5 cursor-pointer shrink-0"
                                  >
                                    <span>View Excerpt</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  {s.section && (
                                    <span className="px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 text-[9px] font-semibold">
                                      {s.section}
                                    </span>
                                  )}
                                  {s.pageNumber && (
                                    <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 text-[9px] font-semibold">
                                      Page {s.pageNumber}
                                    </span>
                                  )}
                                </div>
                                {s.snippet && (
                                  <p className="text-[10px] text-slate-500 line-clamp-2 italic">
                                    "{s.snippet}"
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Actions & Feedback */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-indigo-200/60">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              voiceService.speak(copilotSuggestion.answer, undefined, copilotSuggestion.language);
                              if (activeCall) {
                                const socket = getSocket();
                                socket.emit('call:live_speech', {
                                  callId: activeCall.callId,
                                  sender: 'agent',
                                  senderName: `${user?.name || 'Agent'} (AI Voice)`,
                                  text: copilotSuggestion.answer,
                                  language: copilotSuggestion.language
                                });
                              }
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold shadow-xs transition-colors cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Speak to Call
                          </button>
                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(copilotSuggestion.answer);
                              setCopiedCopilot(true);
                              setTimeout(() => setCopiedCopilot(false), 2000);
                            }}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold transition-colors cursor-pointer shadow-2xs"
                          >
                            {copiedCopilot ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            {copiedCopilot ? 'Copied!' : 'Copy'}
                          </button>
                        </div>

                        {/* Feedback 👍 / 👎 */}
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-semibold text-slate-500 mr-1">Feedback:</span>
                          <button
                            onClick={() => handleCopilotFeedback(true)}
                            title="Mark as useful"
                            className={`p-1.5 rounded-lg border text-xs cursor-pointer transition-all ${copilotFeedbackStatus[copilotSuggestion.query] === 'useful'
                              ? 'bg-emerald-100 border-emerald-300 text-emerald-700 font-bold'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-600'
                              }`}
                          >
                            <ThumbsUp className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => handleCopilotFeedback(false)}
                            title="Mark as inaccurate"
                            className={`p-1.5 rounded-lg border text-xs cursor-pointer transition-all ${copilotFeedbackStatus[copilotSuggestion.query] === 'incorrect'
                              ? 'bg-rose-100 border-rose-300 text-rose-700 font-bold'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-600'
                              }`}
                          >
                            <ThumbsDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Quick Knowledge Base References */}
                  <div className="pt-2 space-y-2">
                    <h4 className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      Official FAQ Topics
                    </h4>
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {[
                        'Core Voice Features & Ultra-low Latency',
                        'Multilingual 6-Language Native Support',
                        'LiveEscalate Human Transfer Protocol',
                        'WebRTC Network & Audio Resilience',
                        'Enterprise Security, Encryption & Privacy',
                        'Audio Diagnostics & Echo Cancellation',
                        'Company Policies, Pricing & Scope Limitations'
                      ].map((topic) => (
                        <button
                          key={topic}
                          onClick={() => {
                            setCopilotSearch(topic);
                            handleRequestKbCopilot(topic);
                          }}
                          className="w-full text-left p-2 rounded-xl bg-slate-50 hover:bg-indigo-50 hover:text-indigo-700 text-xs text-slate-700 border border-slate-200 transition-colors cursor-pointer truncate"
                        >
                          {topic}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. CALL HISTORY TAB */}
      {activeTab === 'history' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">Enterprise Call History</h2>
            <button
              onClick={fetchHistory}
              className="text-xs font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
            >
              Refresh
            </button>
          </div>

          {loadingHistory ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading call history...</div>
          ) : callHistory.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">No calls recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-600">
                <thead className="bg-slate-50 text-slate-700 uppercase font-bold text-[10px] tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4">Date & Time</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Language</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Sentiment</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4 text-right">Intelligence</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {callHistory.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4 font-medium text-slate-800">
                        {new Date(c.startTime).toLocaleString()}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{c.customerName}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{maskPhoneDisplay(c.customerPhone)}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-[10px]">
                          {SUPPORTED_LANGUAGES[(c.language as LanguageCode) || 'en']?.name || 'English'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono font-medium">{formatDuration(c.duration)}</td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          {c.type}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-700'
                          }`}>
                          {c.status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <SentimentBadge
                          sentiment={c.overallSentiment}
                          score={c.sentimentScore}
                          size="xs"
                          requiresAssistance={c.requiresAssistance}
                        />
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">
                        {c.callNotes || '-'}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => setSelectedCallIdForIntel(c.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-700 font-bold rounded-lg border border-purple-200 transition-colors cursor-pointer text-[11px]"
                          title="View post-call AI intelligence, summary, and resolution analysis"
                        >
                          <Sparkles className="w-3 h-3" />
                          AI Summary
                        </button>
                        {c.customerId && (
                          <button
                            onClick={() => setSelectedCustomerId(c.customerId!)}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg text-[11px] cursor-pointer"
                            title="View customer interaction history"
                          >
                            <Users className="w-3 h-3" />
                            Profile
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 4. KNOWLEDGE BASE SEARCH TAB */}
      {activeTab === 'knowledge' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Approved Corporate Knowledge Base</h2>
              <p className="text-xs text-slate-500">
                Official verified answers managed by Administrators. Grounded reference for all customer questions.
              </p>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search approved knowledge..."
                value={kbSearch}
                onChange={(e) => setKbSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 text-slate-900"
              />
            </div>
          </div>

          {loadingKb ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading knowledge entries...</div>
          ) : kbEntries.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">No knowledge entries found.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {kbEntries.map((kb) => (
                <div key={kb.id} className="p-5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-200">
                      {kb.category}
                    </span>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {new Date(kb.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{kb.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{kb.content}</p>
                  {kb.answer && (
                    <div className="mt-2 p-3 bg-white rounded-xl border border-slate-200 text-xs text-indigo-900">
                      <span className="font-bold text-indigo-600 block mb-1">Direct Verified Answer:</span>
                      {kb.answer}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. SUPPORT TICKETS TAB */}
      {activeTab === 'tickets' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
          <SupportTickets isAgentView />
        </div>
      )}

      {/* 6. FOLLOW-UP TASKS TAB */}
      {activeTab === 'tasks' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-6 shadow-xs">
          <FollowUpTasksManager token={token} currentUserId={user?.id} isAgent={true} />
        </div>
      )}

      {/* 7. CONVERSATION INSIGHTS TAB */}
      {activeTab === 'insights' && (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="bg-gradient-to-r from-purple-900 via-indigo-900 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-500/20 border border-purple-400/30 text-purple-200 text-xs font-bold">
                  <Sparkles className="w-3.5 h-3.5 text-purple-300" />
                  Real-Time & Post-Call Telemetry
                </div>
                <h1 className="text-2xl font-black tracking-tight">Conversation Insights & Automatic Summaries</h1>
                <p className="text-sm text-purple-200/80 max-w-2xl">
                  AI-driven intent extraction, repeated inquiry warnings, unresolved customer concern highlights, and automated action items.
                </p>
              </div>
              <button
                onClick={fetchConversationInsights}
                disabled={loadingInsights}
                className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-2xl border border-white/20 text-xs font-bold flex items-center gap-2 backdrop-blur-xs transition-all cursor-pointer self-start sm:self-auto"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingInsights ? 'animate-spin' : ''}`} />
                <span>{loadingInsights ? 'Refreshing...' : 'Refresh Insights'}</span>
              </button>
            </div>
          </div>

          {/* Active Call Live Intelligence Stream (if any) */}
          {Object.keys(liveInsightsMap).length > 0 && (
            <div className="bg-white rounded-3xl border border-purple-200 p-6 space-y-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">Live Call Intelligence Stream</h3>
                </div>
                <span className="text-xs text-purple-700 font-bold bg-purple-50 px-2.5 py-1 rounded-full border border-purple-200">
                  {Object.keys(liveInsightsMap).length} Active Stream{Object.keys(liveInsightsMap).length > 1 ? 's' : ''}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {Object.entries(liveInsightsMap).map(([cId, insight]) => (
                  <div key={cId} className="p-4 rounded-2xl border border-purple-100 bg-gradient-to-br from-purple-50/40 via-white to-slate-50 space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                          <span>{insight.customerName || 'Active Caller'}</span>
                          <span className="text-[10px] text-slate-400 font-mono">({cId.slice(-6)})</span>
                        </div>
                        <div className="text-[11px] font-bold text-purple-700 mt-0.5">
                          Intent: {insight.primaryIntent || 'Detecting...'}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${insight.importantInfoForAgent?.urgencyLevel === 'urgent'
                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                        : insight.importantInfoForAgent?.urgencyLevel === 'high'
                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        }`}>
                        {(insight.importantInfoForAgent?.urgencyLevel || 'normal').toUpperCase()}
                      </span>
                    </div>

                    {insight.isRepeatedQuestion && (
                      <div className="p-2 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900 font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Repeated question detected ({insight.repeatCount}x)</span>
                      </div>
                    )}

                    {insight.unresolvedConcerns && insight.unresolvedConcerns.length > 0 && (
                      <div className="text-[11px] text-rose-800 bg-rose-50/60 p-2 rounded-xl border border-rose-200">
                        <strong className="block text-rose-900">Unresolved Concerns:</strong>
                        {insight.unresolvedConcerns.join(', ')}
                      </div>
                    )}

                    {insight.recommendedLiveGuidance && (
                      <div className="text-[11px] text-slate-700 bg-white p-2.5 rounded-xl border border-slate-200 flex items-start gap-1.5">
                        <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{insight.recommendedLiveGuidance}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500">Filter By Status:</span>
              <div className="flex flex-wrap gap-1">
                {(['all', 'resolved', 'unresolved', 'action_required'] as const).map(flt => (
                  <button
                    key={flt}
                    onClick={() => setInsightsFilter(flt)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${insightsFilter === flt
                      ? 'bg-purple-600 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                  >
                    {flt === 'all' ? 'All Calls' : flt === 'resolved' ? 'Resolved' : flt === 'unresolved' ? 'Unresolved' : 'Action Required'}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-xs text-slate-500 font-mono">
              Showing {
                conversationInsights.filter(item => {
                  if (insightsFilter === 'resolved') return item.resolutionStatus === 'resolved';
                  if (insightsFilter === 'unresolved') return item.resolutionStatus === 'unresolved' || item.resolutionStatus === 'partially_resolved';
                  if (insightsFilter === 'action_required') return item.requiresHumanSupport || (item.followUpTasks && item.followUpTasks.length > 0);
                  return true;
                }).length
              } calls
            </span>
          </div>

          {/* Insights Grid */}
          {loadingInsights && conversationInsights.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">Loading conversation insights...</div>
          ) : conversationInsights.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-3">
              <Sparkles className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs text-slate-500 font-medium">No completed call insights found yet. Insights appear automatically as calls conclude.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {conversationInsights
                .filter(item => {
                  if (insightsFilter === 'resolved') return item.resolutionStatus === 'resolved';
                  if (insightsFilter === 'unresolved') return item.resolutionStatus === 'unresolved' || item.resolutionStatus === 'partially_resolved';
                  if (insightsFilter === 'action_required') return item.requiresHumanSupport || (item.followUpTasks && item.followUpTasks.length > 0);
                  return true;
                })
                .map(item => {
                  return (
                    <div
                      key={item.id}
                      className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5 hover:border-purple-200 hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-extrabold text-slate-900 text-sm">{item.customerName || 'Customer'}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {new Date(item.createdAt).toLocaleDateString()} at {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • ⏱ {formatDuration(item.duration)} • {(item.language || 'en').toUpperCase()}
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold capitalize ${item.resolutionStatus === 'resolved'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : item.resolutionStatus === 'partially_resolved'
                                ? 'bg-blue-100 text-blue-800 border border-blue-300'
                                : item.resolutionStatus === 'escalated_admin'
                                  ? 'bg-purple-100 text-purple-800 border border-purple-300'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}>
                              {(item.resolutionStatus || 'unresolved').replace('_', ' ')}
                            </span>
                            {item.requiresHumanSupport && (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                                Support Needed
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Customer's Main Problem */}
                        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs text-slate-800">
                          <span className="font-bold text-slate-900 block mb-0.5">Primary Intent / Problem:</span>
                          <span className="font-medium text-slate-700">{item.callReason}</span>
                        </div>

                        {/* Overall Summary Snippet */}
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {item.overallSummary}
                        </p>

                        {/* Recommended Next Action */}
                        {item.recommendedNextAction && (
                          <div className="p-2.5 bg-amber-50/80 rounded-xl border border-amber-200 text-xs text-amber-950 font-semibold flex items-start gap-1.5">
                            <ArrowRight className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                            <span>Action: {item.recommendedNextAction}</span>
                          </div>
                        )}
                      </div>

                      {/* Footer Actions */}
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                        <span className="text-[11px] font-mono text-slate-400">
                          ID: #{item.callId ? item.callId.slice(-6).toUpperCase() : item.id.slice(-6).toUpperCase()}
                        </span>
                        <button
                          onClick={() => setSelectedCallIdForIntel(item.callId || item.callRecordId)}
                          className="px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                          <span>View Full Report</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* Customer Profile Modal */}
      <CustomerProfileModal
        customerId={selectedCustomerId}
        isOpen={!!selectedCustomerId}
        onClose={() => setSelectedCustomerId(null)}
        token={token}
      />

      {/* Call Intelligence Modal */}
      <CallIntelligenceModal
        callId={selectedCallIdForIntel}
        isOpen={!!selectedCallIdForIntel}
        onClose={() => setSelectedCallIdForIntel(null)}
        token={token}
        onIntelligenceUpdated={fetchHistory}
      />

      {/* Knowledge Copilot Source Excerpt Citation Modal */}
      {selectedCopilotSource && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-indigo-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 text-indigo-700">
                <FileText className="w-5 h-5" />
                <h3 className="font-extrabold text-slate-900 text-sm">Official Source Citation</h3>
              </div>
              <button
                onClick={() => setSelectedCopilotSource(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 text-sm">{selectedCopilotSource.title}</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-indigo-100 text-indigo-800">
                  {selectedCopilotSource.category}
                </span>
              </div>

              {(selectedCopilotSource.documentTitle || selectedCopilotSource.documentFileName) && (
                <div className="text-[11px] text-slate-500 font-medium">
                  Document: <span className="font-bold text-slate-700">{selectedCopilotSource.documentTitle || selectedCopilotSource.documentFileName}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-0.5">
                {selectedCopilotSource.section && (
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold text-[10px] border border-blue-200">
                    {selectedCopilotSource.section}
                  </span>
                )}
                {selectedCopilotSource.pageNumber && (
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px] border border-slate-200">
                    Page {selectedCopilotSource.pageNumber}
                  </span>
                )}
              </div>

              <div className="pt-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                  Extracted Document Text Excerpt
                </span>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 text-xs leading-relaxed max-h-60 overflow-y-auto whitespace-pre-wrap font-sans">
                  {selectedCopilotSource.snippet || selectedCopilotSource.title}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={() => setSelectedCopilotSource(null)}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                Close Citation
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audio Device Settings Modal */}
      <AudioDeviceModal
        isOpen={showAudioDeviceModal}
        onClose={() => setShowAudioDeviceModal(false)}
      />
    </div>
  );
};
