import React, { useState, useEffect, useRef } from 'react';
import {
  Phone, PhoneCall, PhoneOutgoing, PhoneIncoming, PhoneOff, Clock, Search,
  Filter, Calendar, Play, Pause, Download, FileText, Sparkles, Delete, X,
  Radio, Headphones, CheckCircle2, AlertCircle, XCircle, RotateCcw, Volume2,
  Copy, Check, ShieldCheck, UserCheck, MessageSquare, ArrowUpRight, ArrowDownLeft
} from 'lucide-react';
import { CallRecord, User } from '../types.js';
import {
  validatePhoneNumber,
  maskPhoneDisplay,
  SUPPORTED_COUNTRY_CODES,
  AUTHORIZED_TEST_NUMBERS
} from '../utils/phoneValidation.js';
import { getSocket } from '../services/socket.js';

interface OutboundDialerAndLogsProps {
  token?: string | null;
  currentUser?: User | null;
  onOpenCallIntelligence?: (callId: string) => void;
  onOpenCustomerProfile?: (customerId: string) => void;
  initialTab?: 'dialer' | 'logs';
}

// Telephony DTMF Audio Tone Generator via Web Audio API
function playDtmfTone(digit: string) {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const dtmfFreqs: Record<string, [number, number]> = {
      '1': [697, 1209], '2': [697, 1336], '3': [697, 1477],
      '4': [770, 1209], '5': [770, 1336], '6': [770, 1477],
      '7': [852, 1209], '8': [852, 1336], '9': [852, 1477],
      '*': [941, 1209], '0': [941, 1336], '#': [941, 1477]
    };
    const freqs = dtmfFreqs[digit];
    if (!freqs) return;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.frequency.value = freqs[0];
    osc2.frequency.value = freqs[1];

    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start();
    osc2.start();
    osc1.stop(ctx.currentTime + 0.12);
    osc2.stop(ctx.currentTime + 0.12);
  } catch {
    // Graceful fallback if audio context cannot be initialized
  }
}

export const OutboundDialerAndLogs: React.FC<OutboundDialerAndLogsProps> = ({
  token,
  currentUser,
  onOpenCallIntelligence,
  onOpenCustomerProfile,
  initialTab = 'dialer'
}) => {
  const authToken = token || localStorage.getItem('kaira_token') || localStorage.getItem('token') || '';
  // Navigation Tabs: 'dialer' | 'logs'
  const [activeTab, setActiveTab] = useState<'dialer' | 'logs'>(initialTab);

  // Dialer Inputs
  const [countryCode, setCountryCode] = useState('+91');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [language, setLanguage] = useState<'en' | 'ta' | 'tanglish'>('en');
  const [selectedProvider, setSelectedProvider] = useState<'plivo' | 'exotel' | 'twilio' | 'mock'>('plivo');
  const [providersCatalog, setProvidersCatalog] = useState<Array<{
    provider: string;
    displayName: string;
    configured: boolean;
    callerId?: string;
    message?: string;
    pricing?: {
      rateDisplay: string;
      costPerHourDisplay: string;
      audioStreamingFree: boolean;
      audioStreamingDisplay: string;
      fixedCostsDisplay: string;
      ratePerMinInr: number;
    };
  }>>([]);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [consentGiven, setConsentGiven] = useState(true);
  const [isCalling, setIsCalling] = useState(false);
  const [dialerStatusMsg, setDialerStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Active Call Monitor State
  const [activeCall, setActiveCall] = useState<{
    callId: string;
    providerCallSid?: string;
    customerName: string;
    customerPhone: string;
    language: string;
    status: 'initiated' | 'ringing' | 'answered' | 'connected' | 'completed' | 'busy' | 'no-answer' | 'failed' | 'taken_over' | string;
    duration: number;
    transcripts: Array<{ id: string; sender: 'ai' | 'customer' | 'system'; senderName?: string; text: string; time: string }>;
  } | null>(null);

  // Telephony Gateway Status
  const [providerStatus, setProviderStatus] = useState<{
    configured: boolean;
    provider: string;
    displayName: string;
    callerId?: string;
    message?: string;
  } | null>(null);

  const fetchProviderStatus = async () => {
    try {
      const [statusRes, catalogRes] = await Promise.all([
        fetch('/api/telephony/status', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
        }),
        fetch('/api/telephony/providers', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
        })
      ]);
      if (statusRes.ok) {
        const data = await statusRes.json();
        setProviderStatus(data);
        if (data?.provider && ['plivo', 'exotel', 'twilio', 'mock'].includes(data.provider)) {
          setSelectedProvider(data.provider);
        }
      }
      if (catalogRes.ok) {
        const cat = await catalogRes.json();
        if (Array.isArray(cat.providers)) {
          setProvidersCatalog(cat.providers);
        }
        if (cat.activeProvider && ['plivo', 'exotel', 'twilio', 'mock'].includes(cat.activeProvider)) {
          setSelectedProvider(cat.activeProvider);
        }
      }
    } catch {
      // Graceful fallback
    }
  };

  const handleSelectProvider = async (prov: 'plivo' | 'exotel' | 'twilio' | 'mock') => {
    setSelectedProvider(prov);
    setSwitchingProvider(true);
    try {
      const res = await fetch('/api/telephony/provider', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ provider: prov })
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.providers)) {
          setProvidersCatalog(data.providers);
          const matched = data.providers.find((p: any) => p.provider === prov);
          if (matched) setProviderStatus(matched);
        }
      }
    } catch {
      // ignore error
    } finally {
      setSwitchingProvider(false);
    }
  };

  // Call Logs & History State
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterDirection, setFilterDirection] = useState<'all' | 'outgoing' | 'incoming'>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'initiated' | 'ringing' | 'connected' | 'completed' | 'failed'>('all');
  const [filterDatePreset, setFilterDatePreset] = useState<'all' | 'today' | 'yesterday' | 'week'>('all');
  const [filterCustomDate, setFilterCustomDate] = useState('');

  // Audio Playback & Transcript Inspection Modals
  const [playingCallId, setPlayingCallId] = useState<string | null>(null);
  const [selectedTranscriptCall, setSelectedTranscriptCall] = useState<CallRecord | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  // Fetch Calls from Backend
  const fetchCalls = async () => {
    setLoadingCalls(true);
    try {
      const params = new URLSearchParams();
      if (filterDirection !== 'all') params.append('direction', filterDirection);
      if (filterStatus !== 'all') params.append('status', filterStatus);
      if (searchQuery.trim()) params.append('search', searchQuery.trim());
      if (filterCustomDate) params.append('date', filterCustomDate);

      const res = await fetch(`/api/calls?${params.toString()}`, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
      });
      if (!res.ok) throw new Error('Failed to load call logs');
      const data = await res.json();
      setCalls(data.calls || []);
    } catch (err: any) {
      console.warn('[CallLogs] Error loading calls:', err.message);
    } finally {
      setLoadingCalls(false);
    }
  };

  useEffect(() => {
    fetchCalls();
    fetchProviderStatus();
  }, [authToken, filterDirection, filterStatus, filterCustomDate]);

  // Live Socket.IO Listeners for Call Lifecycle
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleStatusChanged = (data: any) => {
      if (data?.callId) {
        setActiveCall(prev => {
          if (!prev || prev.callId !== data.callId) return prev;
          let mappedStatus = data.status || prev.status;
          if (['active', 'in-progress'].includes(mappedStatus)) {
            mappedStatus = 'connected';
          }
          return {
            ...prev,
            status: mappedStatus,
            providerCallSid: data.providerCallSid || prev.providerCallSid,
            duration: data.duration !== undefined ? data.duration : prev.duration
          };
        });
      }
      fetchCalls();
    };

    const handleLiveTranscript = (data: any) => {
      if (!data || !data.text) return;
      setActiveCall(prev => {
        if (!prev) return null;
        if (data.callId && data.callId !== prev.callId) return prev;
        const isDup = prev.transcripts.some(t => t.text === data.text && t.sender === data.sender);
        if (isDup) return prev;
        return {
          ...prev,
          transcripts: [
            ...prev.transcripts,
            {
              id: 'tr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
              sender: data.sender,
              senderName: data.senderName,
              text: data.text,
              time: new Date().toLocaleTimeString()
            }
          ]
        };
      });
    };

    const handleBargeIn = (data: any) => {
      if (data?.callId) {
        setActiveCall(prev => {
          if (!prev || prev.callId !== data.callId) return prev;
          return {
            ...prev,
            transcripts: [
              ...prev.transcripts,
              {
                id: 'barge_' + Date.now(),
                sender: 'system',
                text: '⚡ Barge-in: Customer spoke. AI speech paused instantly.',
                time: new Date().toLocaleTimeString()
              }
            ]
          };
        });
      }
    };

    const handleCallEnded = (data: any) => {
      if (data?.callId && activeCall?.callId === data.callId) {
        setActiveCall(prev => prev ? { ...prev, status: 'completed' } : null);
      }
      fetchCalls();
    };

    socket.on('call:status_changed', handleStatusChanged);
    socket.on('telephony:status_update', handleStatusChanged);
    socket.on('call:transcript', handleLiveTranscript);
    socket.on('call:barge_in', handleBargeIn);
    socket.on('call:ended', handleCallEnded);

    return () => {
      socket.off('call:status_changed', handleStatusChanged);
      socket.off('telephony:status_update', handleStatusChanged);
      socket.off('call:transcript', handleLiveTranscript);
      socket.off('call:barge_in', handleBargeIn);
      socket.off('call:ended', handleCallEnded);
    };
  }, [activeCall?.callId]);

  // Duration Timer for Active Call
  useEffect(() => {
    let timer: any = null;
    if (activeCall && !['completed', 'failed'].includes(activeCall.status)) {
      timer = setInterval(() => {
        setActiveCall(prev => prev ? { ...prev, duration: prev.duration + 1 } : null);
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [activeCall?.status]);

  // Dial Pad Key Press Handler
  const handleDialPadPress = (digit: string) => {
    playDtmfTone(digit);
    setPhoneNumber(prev => prev + digit);
  };

  // Backspace & Clear
  const handleBackspace = () => {
    setPhoneNumber(prev => prev.slice(0, -1));
  };

  const handleClear = () => {
    setPhoneNumber('');
    setDialerStatusMsg(null);
  };

  // Initiate Outbound Phone Call
  const handleStartCall = async () => {
    if (!phoneNumber.trim()) {
      setDialerStatusMsg({ type: 'error', text: 'Please enter a valid mobile phone number.' });
      return;
    }
    if (!consentGiven) {
      setDialerStatusMsg({ type: 'error', text: 'Customer consent is required before initiating automated phone calls.' });
      return;
    }

    const val = validatePhoneNumber(phoneNumber, countryCode);
    if (!val.isValid || !val.normalizedNumber) {
      setDialerStatusMsg({ type: 'error', text: val.error || 'Invalid phone number format.' });
      return;
    }

    setIsCalling(true);
    setDialerStatusMsg(null);

    try {
      const res = await fetch('/api/telephony/outbound-ai-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({
          customerName: customerName.trim() || 'Valued Customer',
          customerPhone: val.normalizedNumber,
          countryCode,
          language,
          provider: selectedProvider
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initiate outbound call.');
      }

      const activeProvLabel = selectedProvider.toUpperCase();
      setDialerStatusMsg({
        type: 'success',
        text: `Call initiated to ${val.maskedNumber || val.normalizedNumber} via ${activeProvLabel}${data.providerCallSid ? ` (ID: ${data.providerCallSid})` : ''}.`
      });

      setActiveCall({
        callId: data.callId,
        providerCallSid: data.providerCallSid,
        customerName: customerName.trim() || 'Valued Customer',
        customerPhone: val.maskedNumber || val.normalizedNumber,
        language,
        status: data.status || 'ringing',
        duration: 0,
        transcripts: [
          {
            id: 'sys_1',
            sender: 'system',
            text: `Dialing ${val.maskedNumber || val.normalizedNumber} via ${activeProvLabel} REST API (ID: ${data.providerCallSid || data.callId})...`,
            time: new Date().toLocaleTimeString()
          }
        ]
      });

      fetchCalls();
    } catch (err: any) {
      setDialerStatusMsg({ type: 'error', text: err.message || 'Error initiating outbound call.' });
    } finally {
      setIsCalling(false);
    }
  };

  // Human Takeover of Active Call
  const handleTakeoverCall = async () => {
    if (!activeCall) return;
    try {
      const res = await fetch('/api/telephony/takeover-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ callId: activeCall.callId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to take over call');

      setActiveCall(prev => prev ? {
        ...prev,
        status: 'taken_over',
        transcripts: [
          ...prev.transcripts,
          {
            id: 'takeover_' + Date.now(),
            sender: 'system',
            text: '👤 Human operator took over the call. AI responses paused.',
            time: new Date().toLocaleTimeString()
          }
        ]
      } : null);
    } catch (err: any) {
      alert(err.message || 'Error taking over call');
    }
  };

  // Terminate Active Call
  const handleEndCall = async () => {
    if (!activeCall) return;
    try {
      await fetch('/api/telephony/terminate-call', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        body: JSON.stringify({ callId: activeCall.callId })
      });
      setActiveCall(prev => prev ? {
        ...prev,
        status: 'completed',
        transcripts: [
          ...prev.transcripts,
          {
            id: 'term_' + Date.now(),
            sender: 'system',
            text: 'Call ended by operator.',
            time: new Date().toLocaleTimeString()
          }
        ]
      } : null);
      fetchCalls();
    } catch (err: any) {
      alert(err.message || 'Error ending call');
    }
  };

  // Copy phone number to clipboard
  const handleCopyPhone = (phone: string) => {
    navigator.clipboard.writeText(phone);
    setCopiedPhone(phone);
    setTimeout(() => setCopiedPhone(null), 2000);
  };

  // Download Recording
  const handleDownloadRecording = async (recordingUrl: string, filename: string) => {
    try {
      const res = await fetch(recordingUrl, {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      alert('Could not download audio recording.');
    }
  };

  // Filtered Calls list based on client-side search & date presets
  const filteredCalls = calls.filter(c => {
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matches = (c.customerPhone && c.customerPhone.toLowerCase().includes(q)) ||
        (c.customerName && c.customerName.toLowerCase().includes(q)) ||
        (c.callId && c.callId.toLowerCase().includes(q));
      if (!matches) return false;
    }

    if (filterDatePreset !== 'all') {
      const callDate = new Date(c.startTime);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      if (filterDatePreset === 'today') {
        if (callDate < today) return false;
      } else if (filterDatePreset === 'yesterday') {
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        if (callDate < yesterday || callDate >= today) return false;
      } else if (filterDatePreset === 'week') {
        const weekAgo = new Date(today);
        weekAgo.setDate(weekAgo.getDate() - 7);
        if (callDate < weekAgo) return false;
      }
    }

    return true;
  });

  // Dial pad keys definition (standard 12-key telephony pad)
  const dialPadKeys = [
    { key: '1', sub: ' ' },
    { key: '2', sub: 'ABC' },
    { key: '3', sub: 'DEF' },
    { key: '4', sub: 'GHI' },
    { key: '5', sub: 'JKL' },
    { key: '6', sub: 'MNO' },
    { key: '7', sub: 'PQRS' },
    { key: '8', sub: 'TUV' },
    { key: '9', sub: 'WXYZ' },
    { key: '*', sub: ' ' },
    { key: '0', sub: '+' },
    { key: '#', sub: ' ' }
  ];

  return (
    <div className="space-y-6">
      {/* Module Navigation Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
            <span>Outbound Call Dialer & Call Logs</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-700 border border-purple-200">
              Plivo · Exotel · Twilio Streams
            </span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Professional dial pad for direct outbound telephone calling with live AI two-way voice streaming and detailed call logging.
          </p>
        </div>

        {/* Tab Switcher Buttons */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('dialer')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all cursor-pointer ${activeTab === 'dialer'
              ? 'bg-white text-slate-900 shadow-sm font-bold'
              : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Phone className="w-4 h-4 text-purple-600" />
            <span>Outbound Dialer</span>
            {activeCall && !['completed', 'failed'].includes(activeCall.status) && (
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('logs');
              fetchCalls();
            }}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all cursor-pointer ${activeTab === 'logs'
              ? 'bg-white text-slate-900 shadow-sm font-bold'
              : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <Clock className="w-4 h-4 text-purple-600" />
            <span>Call Logs ({calls.length})</span>
          </button>
        </div>
      </div>

      {/* Telephony Gateway & Carrier Pricing Comparison */}
      {(providerStatus || providersCatalog.length > 0) && (
        <div className="space-y-3">
          {providerStatus && (
            <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-all ${providerStatus.configured
              ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950 shadow-2xs'
              : 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-2xs'
              }`}>
              <div className="flex items-start sm:items-center gap-3">
                <div className={`p-2.5 rounded-xl shrink-0 ${providerStatus.configured ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                  <Radio className={`w-4 h-4 ${providerStatus.configured ? 'text-emerald-600' : 'text-amber-600 animate-pulse'}`} />
                </div>
                <div>
                  <div className="font-extrabold flex flex-wrap items-center gap-2">
                    <span>Telephony Gateway: {providerStatus.displayName}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${providerStatus.configured
                      ? 'bg-emerald-200 text-emerald-900 border border-emerald-300'
                      : 'bg-amber-200 text-amber-900 border border-amber-300'
                      }`}>
                      {providerStatus.configured ? 'Live Carrier Calling Ready' : 'Carrier Credentials Required'}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600 leading-relaxed">
                    {providerStatus.message}
                  </p>
                </div>
              </div>
              {providerStatus.callerId && (
                <div className="font-mono font-bold text-xs bg-white px-3 py-1.5 rounded-xl border border-slate-200 text-slate-800 shrink-0 self-start sm:self-auto shadow-2xs">
                  Caller ID: {providerStatus.callerId}
                </div>
              )}
            </div>
          )}

          {providersCatalog.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {providersCatalog
                .filter((p) => ['plivo', 'exotel', 'twilio'].includes(p.provider))
                .map((p) => {
                  const isActive = selectedProvider === p.provider;
                  return (
                    <button
                      key={p.provider}
                      type="button"
                      disabled={switchingProvider}
                      onClick={() => handleSelectProvider(p.provider as 'plivo' | 'exotel' | 'twilio')}
                      className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${isActive
                        ? 'bg-indigo-50/90 border-indigo-400 ring-2 ring-indigo-200 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-indigo-300'
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-sm text-slate-900 capitalize">{p.provider}</span>
                        <div className="flex items-center gap-1.5">
                          {p.pricing?.audioStreamingFree && (
                            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                              Free Stream
                            </span>
                          )}
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${p.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                            {isActive ? 'Selected' : (p.configured ? 'Ready' : 'Setup')}
                          </span>
                        </div>
                      </div>
                      {p.pricing && (
                        <div className="mt-2 space-y-0.5 text-[11px] text-slate-600">
                          <div className="font-bold text-slate-800">
                            {p.pricing.rateDisplay} · {p.pricing.costPerHourDisplay}
                          </div>
                          <div className="text-slate-500 leading-snug">{p.pricing.fixedCostsDisplay}</div>
                        </div>
                      )}
                    </button>
                  );
                })}
            </div>
          )}

          {/* Option B Hybrid Bar: ₹0 Public Website Link (/talk) + Embeddable Floating Widget */}
          <div className="p-3.5 rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/80 to-purple-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-extrabold text-indigo-950">Hybrid Channel Ready: ₹0 Website Calls (/talk) + {selectedProvider.toUpperCase()} +91 PSTN</div>
              <p className="text-slate-600 mt-0.5">
                Share <code className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono text-[11px]">{typeof window !== 'undefined' ? `${window.location.origin}/talk` : '/talk'}</code> on Google, Instagram, WhatsApp or QR for ₹0 browser calls using the same AI brain.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') window.open('/talk', '_blank', 'noopener,noreferrer');
                }}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
              >
                Open /talk (₹0)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && navigator.clipboard) {
                    const snippet = `<script src="${window.location.origin}/api/voice/widget.js"></script>`;
                    navigator.clipboard.writeText(snippet);
                    setDialerStatusMsg({ type: 'info', text: 'Copied embed script for your website footer!' });
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-800 font-bold border border-indigo-200 cursor-pointer"
              >
                Copy Website Widget
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: OUTBOUND DIALER & ACTIVE CALL MONITOR                              */}
      {/* ========================================================================= */}
      {activeTab === 'dialer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* DIALER KEYPAD CARD */}
          <div className="lg:col-span-5 bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-6 shadow-xl border border-indigo-800/40 space-y-5">
            <div className="flex items-center justify-between border-b border-indigo-800/50 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-purple-500/20 text-purple-300 rounded-xl border border-purple-500/30">
                  <PhoneCall className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-white">Telephone Dial Pad</h2>
                  <p className="text-[11px] text-indigo-300/70">Carrier PSTN Outbound Call</p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                8kHz μ-law Ready
              </span>
            </div>

            {/* Country Code and Phone Number Display Bar */}
            <div className="bg-black/50 rounded-2xl p-3 border border-indigo-700/50 space-y-2">
              <div className="flex items-center gap-2">
                {/* Country Code Dropdown */}
                <select
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  className="px-2.5 py-2 text-xs bg-slate-900 border border-indigo-500/40 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-white font-semibold cursor-pointer"
                >
                  {SUPPORTED_COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.code}
                    </option>
                  ))}
                </select>

                {/* Number Input */}
                <input
                  type="tel"
                  placeholder="Enter digits or click pad"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value.replace(/[^\d+*#]/g, ''))}
                  className="flex-1 px-3 py-2 text-base font-mono font-bold tracking-wider bg-transparent border-0 text-white placeholder-indigo-300/30 focus:outline-none"
                />

                {/* Backspace Button */}
                {phoneNumber && (
                  <button
                    type="button"
                    onClick={handleBackspace}
                    className="p-2 text-indigo-300 hover:text-white hover:bg-white/10 rounded-xl transition cursor-pointer"
                    title="Delete digit"
                  >
                    <Delete className="w-4 h-4" />
                  </button>
                )}

                {/* Clear All */}
                {phoneNumber && (
                  <button
                    type="button"
                    onClick={handleClear}
                    className="p-1.5 text-rose-300 hover:text-white hover:bg-rose-500/20 rounded-xl transition cursor-pointer"
                    title="Clear number"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Dial Pad Grid (3 Columns x 4 Rows) */}
            <div className="grid grid-cols-3 gap-2.5 pt-1">
              {dialPadKeys.map(({ key, sub }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleDialPadPress(key)}
                  className="group flex flex-col items-center justify-center p-3 rounded-2xl bg-white/5 hover:bg-purple-600/30 active:scale-95 border border-white/10 hover:border-purple-400/50 transition-all cursor-pointer shadow-xs"
                >
                  <span className="text-xl font-extrabold text-white group-hover:text-purple-200">{key}</span>
                  <span className="text-[9px] uppercase tracking-widest text-indigo-300/70 group-hover:text-purple-300 font-semibold h-3">
                    {sub}
                  </span>
                </button>
              ))}
            </div>

            {/* Quick Demonstration Allowlist Lines */}
            <div className="space-y-1.5 pt-1">
              <span className="text-[10px] uppercase font-bold tracking-wider text-indigo-300 flex items-center gap-1">
                <Radio className="w-3 h-3 text-purple-400" /> Test Lines (Click to fill)
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {AUTHORIZED_TEST_NUMBERS.slice(0, 6).map((n, idx) => (
                  <button
                    key={n.raw}
                    type="button"
                    onClick={() => {
                      setCountryCode('+91');
                      setPhoneNumber(n.raw);
                      setCustomerName(`Customer Line ${idx + 1}`);
                    }}
                    className="p-1.5 rounded-lg text-left text-[11px] font-mono bg-white/5 hover:bg-white/10 border border-white/10 text-indigo-200 transition cursor-pointer"
                  >
                    L{idx + 1}: {n.raw.slice(0, 5)}..
                  </button>
                ))}
              </div>
            </div>

            {/* Customer Details Form Row */}
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-indigo-800/40">
              <div>
                <label className="block text-[10px] font-bold text-indigo-300 uppercase tracking-wider mb-1">
                  Customer Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Ramesh"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white/10 border border-white/10 rounded-xl focus:outline-none focus:ring-1 focus:ring-purple-400 text-white placeholder-indigo-300/40"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-indigo-300 uppercase tracking-wider mb-1">
                  AI Language
                </label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'en' | 'ta' | 'tanglish')}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-900 border border-white/10 rounded-xl focus:outline-none focus:ring-1 focus:ring-purple-400 text-white font-semibold cursor-pointer"
                >
                  <option value="en">🇬🇧 English</option>
                  <option value="tanglish">🇮🇳 Tanglish (தமிழ் + Eng)</option>
                  <option value="ta">🇮🇳 தமிழ் (Tamil)</option>
                </select>
              </div>
            </div>

            {/* Consent Checkbox */}
            <label className="flex items-center gap-2 cursor-pointer text-[11px] text-indigo-200 pt-1">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={(e) => setConsentGiven(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-purple-600 focus:ring-purple-500 bg-slate-900 border-white/30"
              />
              <span>Customer consent obtained for automated AI telephone calling</span>
            </label>

            {/* Main Action Call Button */}
            <button
              type="button"
              onClick={handleStartCall}
              disabled={!phoneNumber.trim() || !consentGiven || isCalling}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-2xl text-sm font-bold text-white bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-40 transition-all shadow-lg shadow-emerald-950/50 cursor-pointer"
            >
              <PhoneOutgoing className="w-5 h-5 animate-pulse" />
              <span>{isCalling ? 'Initiating Carrier Call...' : 'Call Customer'}</span>
            </button>

            {/* Status Alert Message */}
            {dialerStatusMsg && (
              <div className={`p-2.5 rounded-xl text-xs font-medium border ${dialerStatusMsg.type === 'success'
                ? 'bg-emerald-900/40 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-900/40 border-rose-500/40 text-rose-200'
                }`}>
                {dialerStatusMsg.text}
              </div>
            )}
          </div>

          {/* ACTIVE CALL MONITOR & LIVE STREAM SCREEN */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <span>Live Call Stream Monitor</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    Two-Way Audio
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Real-time status transitions, streaming Deepgram STT, and barge-in detection.
                </p>
              </div>

              {activeCall ? (
                <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                  Live Call Active
                </span>
              ) : (
                <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-500">
                  Idle (No Active Call)
                </span>
              )}
            </div>

            {/* Active Call Live Screen */}
            {activeCall ? (
              <div className="bg-slate-950 text-white rounded-2xl p-5 border border-slate-800 space-y-4 shadow-inner">
                {/* Status and Customer Details Header */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      {/* Real-time Status Badge */}
                      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border capitalize ${activeCall.status === 'initiated'
                        ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                        : activeCall.status === 'ringing'
                          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 animate-pulse'
                          : activeCall.status === 'answered'
                            ? 'bg-teal-500/20 text-teal-300 border-teal-500/40'
                            : ['connected', 'active', 'in-progress'].includes(activeCall.status)
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : activeCall.status === 'taken_over'
                                ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                                : activeCall.status === 'completed'
                                  ? 'bg-slate-500/20 text-slate-300 border-slate-500/40'
                                  : activeCall.status === 'busy' || activeCall.status === 'no-answer'
                                    ? 'bg-orange-500/20 text-orange-300 border-orange-500/40'
                                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        }`}>
                        <span className={`w-2 h-2 rounded-full ${['connected', 'active', 'in-progress'].includes(activeCall.status)
                          ? 'bg-emerald-400 animate-ping'
                          : activeCall.status === 'ringing'
                            ? 'bg-amber-400 animate-bounce'
                            : 'bg-current'
                          }`} />
                        {activeCall.status === 'initiated' && '● Initiated (Connecting Carrier...)'}
                        {activeCall.status === 'ringing' && '🔔 Ringing (Alerting Customer Handset...)'}
                        {activeCall.status === 'answered' && '🟢 Answered (Connecting Media Stream...)'}
                        {['connected', 'active', 'in-progress'].includes(activeCall.status) && '🟢 Connected (AI Speech Live)'}
                        {activeCall.status === 'taken_over' && '👤 Human Operator Active'}
                        {activeCall.status === 'completed' && '⚪ Completed'}
                        {activeCall.status === 'busy' && '🟠 Line Busy'}
                        {activeCall.status === 'no-answer' && '🟠 No Answer'}
                        {activeCall.status === 'failed' && '🔴 Call Failed'}
                      </span>

                      {/* Live Call Duration */}
                      <span className="font-mono text-xs text-emerald-300 bg-emerald-950/80 px-2.5 py-1 rounded-lg border border-emerald-800/40 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {String(Math.floor(activeCall.duration / 60)).padStart(2, '0')}:{String(activeCall.duration % 60).padStart(2, '0')}
                      </span>

                      {/* Twilio Call SID Badge */}
                      {activeCall.providerCallSid && (
                        <span className="font-mono text-[10px] text-indigo-300 bg-white/10 px-2.5 py-1 rounded-lg border border-white/20" title="Twilio Call SID">
                          SID: {activeCall.providerCallSid}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <span className="font-bold text-sm text-white">{activeCall.customerName}</span>
                      <span className="font-mono text-xs text-indigo-300">({activeCall.customerPhone})</span>
                      <span className="text-[11px] text-purple-300 font-semibold uppercase">
                        [{activeCall.language === 'ta' ? 'தமிழ்' : 'English'}]
                      </span>
                    </div>
                  </div>

                  {/* Actions: Take Over & End Call */}
                  <div className="flex items-center gap-2">
                    {activeCall.status !== 'completed' && activeCall.status !== 'taken_over' && (
                      <button
                        type="button"
                        onClick={handleTakeoverCall}
                        className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Headphones className="w-3.5 h-3.5" />
                        Take Over
                      </button>
                    )}
                    {activeCall.status !== 'completed' && (
                      <button
                        type="button"
                        onClick={handleEndCall}
                        className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        End Call
                      </button>
                    )}
                  </div>
                </div>

                {/* Dual-Voice Soundwave Audio Visualizer */}
                {['connected', 'active', 'in-progress'].includes(activeCall.status) && (
                  <div className="flex items-center justify-between p-3 rounded-xl bg-indigo-950/60 border border-indigo-800/40 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-purple-400 animate-pulse" />
                      <span className="text-purple-300 font-semibold">AI Specialist Speaking</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => (
                        <span
                          key={i}
                          className="w-1 bg-purple-400 rounded-full animate-pulse"
                          style={{ height: `${Math.sin(i) * 12 + 16}px`, animationDelay: `${i * 0.12}s` }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-indigo-300 font-semibold">Customer Microphone Stream</span>
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                    </div>
                  </div>
                )}

                {/* Real-time Streaming Transcripts */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-purple-400" /> Live Conversation Transcripts (Deepgram Nova-2)
                  </div>
                  <div className="bg-black/60 rounded-xl p-3.5 max-h-64 overflow-y-auto space-y-2 border border-white/10 text-xs">
                    {activeCall.transcripts.length === 0 ? (
                      <p className="text-slate-400 text-center py-6 italic">Waiting for customer to answer handset...</p>
                    ) : (
                      activeCall.transcripts.map((t) => (
                        <div key={t.id} className={`flex flex-col ${t.sender === 'ai' ? 'items-start' : t.sender === 'customer' ? 'items-end' : 'items-center'}`}>
                          {t.sender === 'system' ? (
                            <span className="text-[11px] text-indigo-300/80 italic py-0.5">{t.text}</span>
                          ) : (
                            <div className={`p-2.5 rounded-xl max-w-[85%] ${t.sender === 'ai'
                              ? 'bg-purple-900/70 border border-purple-500/40 text-purple-100'
                              : 'bg-indigo-900/70 border border-indigo-500/40 text-indigo-100'
                              }`}>
                              <div className="text-[10px] uppercase font-bold text-indigo-300 flex items-center justify-between gap-4 mb-1">
                                <span>{t.sender === 'ai' ? '🤖 KAIRA AI Specialist' : `👤 ${activeCall.customerName}`}</span>
                                <span className="text-[9px] text-indigo-400 font-mono">{t.time}</span>
                              </div>
                              <p className="leading-relaxed">{t.text}</p>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-center py-16 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                <Phone className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <h3 className="text-sm font-bold text-slate-700">Dialer Ready for Outbound Call</h3>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                  Enter a customer phone number on the dial pad and click Call to start a two-way AI telephone conversation.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: CALL LOGS PAGE (SEARCH, FILTERS, RECORDINGS, TRANSCRIPTS)         */}
      {/* ========================================================================= */}
      {activeTab === 'logs' && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-xs space-y-5">
          {/* Top Filter and Search Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                placeholder="Search by phone number, customer name, call ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500/20 text-slate-900"
              />
            </div>

            {/* Filters Row: Direction, Status, Date Preset, Custom Date */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Direction Filter */}
              <select
                value={filterDirection}
                onChange={(e) => setFilterDirection(e.target.value as any)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-semibold focus:outline-none focus:ring-2 focus:ring-purple-500/20 cursor-pointer"
              >
                <option value="all">All Directions</option>
                <option value="outgoing">↗ Outgoing Only</option>
                <option value="incoming">↙ Incoming Only</option>
              </select>

              {/* Status Filter */}
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value as any)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 font-semibold focus:outline-none focus:ring-2 focus:ring-purple-500/20 cursor-pointer"
              >
                <option value="all">All Statuses</option>
                <option value="initiated">Initiated</option>
                <option value="ringing">Ringing</option>
                <option value="connected">Connected</option>
                <option value="completed">Completed</option>
                <option value="busy">Busy / No Answer</option>
                <option value="failed">Failed</option>
              </select>

              {/* Date Preset Buttons */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                {(['all', 'today', 'yesterday', 'week'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setFilterDatePreset(p);
                      setFilterCustomDate('');
                    }}
                    className={`px-2.5 py-1 rounded-lg capitalize transition cursor-pointer text-[11px] font-bold ${filterDatePreset === p && !filterCustomDate
                      ? 'bg-white text-purple-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    {p === 'all' ? 'All' : p}
                  </button>
                ))}
              </div>

              {/* Specific Date Picker */}
              <input
                type="date"
                value={filterCustomDate}
                onChange={(e) => {
                  setFilterCustomDate(e.target.value);
                  setFilterDatePreset('all');
                }}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-purple-500/20 cursor-pointer"
              />

              {/* Refresh Button */}
              <button
                type="button"
                onClick={fetchCalls}
                className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
                title="Refresh logs"
              >
                <RotateCcw className={`w-4 h-4 ${loadingCalls ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {/* Call Logs Table */}
          {filteredCalls.length === 0 ? (
            <div className="text-center py-16 bg-slate-50 rounded-2xl border border-dashed border-slate-200">
              <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <h3 className="text-sm font-bold text-slate-700">No Call Logs Found</h3>
              <p className="text-xs text-slate-400 mt-1">
                No calls match your active filter criteria. Try adjusting your search query or filters.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200/80">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200 uppercase font-semibold text-[10px] tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Customer Phone Number</th>
                    <th className="py-3 px-4">Date & Time</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4">Direction</th>
                    <th className="py-3 px-4">Call Status</th>
                    <th className="py-3 px-4">Recording</th>
                    <th className="py-3 px-4">Transcript</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredCalls.map((call) => {
                    const audioSrc = call.recordingUrl
                      ? (authToken && !call.recordingUrl.includes('token=')
                        ? `${call.recordingUrl}${call.recordingUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(authToken)}`
                        : call.recordingUrl)
                      : null;
                    const isPlaying = playingCallId === call.id;

                    return (
                      <tr key={call.id} className="hover:bg-slate-50/70 transition-colors">
                        {/* Customer Phone & Name */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <div>
                              <div className="font-bold text-slate-900">{call.customerName || 'Customer'}</div>
                              <div className="font-mono text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                                <span>{maskPhoneDisplay(call.customerPhone)}</span>
                                {call.customerPhone && (
                                  <button
                                    type="button"
                                    onClick={() => handleCopyPhone(call.customerPhone!)}
                                    className="text-slate-400 hover:text-slate-600 transition"
                                    title="Copy phone number"
                                  >
                                    {copiedPhone === call.customerPhone ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                              {call.providerCallSid && (
                                <div className="font-mono text-[9px] text-indigo-500 mt-0.5 select-all" title="Twilio Call SID">
                                  SID: {call.providerCallSid}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Date and Time */}
                        <td className="py-3.5 px-4 text-slate-600">
                          <div className="font-semibold">{new Date(call.startTime).toLocaleDateString()}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{new Date(call.startTime).toLocaleTimeString()}</div>
                        </td>

                        {/* Duration */}
                        <td className="py-3.5 px-4 font-mono font-bold text-slate-700">
                          {call.duration ? `${Math.floor(call.duration / 60)}m ${call.duration % 60}s` : '0s'}
                        </td>

                        {/* Incoming / Outgoing Direction */}
                        <td className="py-3.5 px-4">
                          {call.direction === 'outgoing' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                              <ArrowUpRight className="w-3 h-3 text-purple-600" /> Outgoing
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              <ArrowDownLeft className="w-3 h-3 text-blue-600" /> Incoming
                            </span>
                          )}
                        </td>

                        {/* Call Status Badge */}
                        <td className="py-3.5 px-4">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border capitalize ${call.status === 'completed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : ['active', 'ringing', 'connected', 'in-progress'].includes(call.status)
                              ? 'bg-amber-50 text-amber-700 border-amber-200 animate-pulse'
                              : call.status === 'initiated'
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                : ['busy', 'no-answer'].includes(call.status)
                                  ? 'bg-orange-50 text-orange-700 border-orange-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                            ● {call.status}
                          </span>
                          {call.failureReason && (
                            <div className="text-[10px] text-rose-600 font-normal mt-1 max-w-[170px] truncate" title={call.failureReason}>
                              {call.failureReason}
                            </div>
                          )}
                        </td>

                        {/* Recording Link / Listen Button */}
                        <td className="py-3.5 px-4">
                          {audioSrc ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isPlaying) {
                                    setPlayingCallId(null);
                                  } else {
                                    setPlayingCallId(call.id);
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 transition cursor-pointer"
                              >
                                {isPlaying ? <Pause className="w-3.5 h-3.5 text-purple-700" /> : <Play className="w-3.5 h-3.5 text-purple-700" />}
                                <span>{isPlaying ? 'Pause' : 'Listen'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadRecording(audioSrc, `KAIRA-${call.direction}-${call.callId}.wav`)}
                                className="p-1 rounded text-slate-400 hover:text-purple-600 transition cursor-pointer"
                                title="Download audio"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">No recording</span>
                          )}
                        </td>

                        {/* Transcript Link */}
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => setSelectedTranscriptCall(call)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 transition cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-indigo-600" />
                            <span>Transcript</span>
                          </button>
                        </td>

                        {/* Actions: AI Summary */}
                        <td className="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                          {onOpenCallIntelligence && (
                            <button
                              type="button"
                              onClick={() => onOpenCallIntelligence(call.id)}
                              className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-800 rounded-lg font-semibold transition-colors cursor-pointer text-xs inline-flex items-center gap-1"
                              title="AI Call Summary"
                            >
                              <Sparkles className="w-3 h-3 text-purple-600" />
                              AI Summary
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Option B Hybrid Bar: ₹0 Public Website Link (/talk) + Embeddable Floating Widget */}
          <div className="p-3.5 rounded-2xl border border-indigo-200 bg-gradient-to-r from-indigo-50/80 to-purple-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-extrabold text-indigo-950">Hybrid Channel Ready: ₹0 Website Calls (/talk) + {selectedProvider.toUpperCase()} +91 PSTN</div>
              <p className="text-slate-600 mt-0.5">
                Share <code className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono text-[11px]">{typeof window !== 'undefined' ? `${window.location.origin}/talk` : '/talk'}</code> on Google, Instagram, WhatsApp or QR for ₹0 browser calls using the same AI brain.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined') window.open('/talk', '_blank', 'noopener,noreferrer');
                }}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
              >
                Open /talk (₹0)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && navigator.clipboard) {
                    const snippet = `<script src="${window.location.origin}/api/voice/widget.js"></script>`;
                    navigator.clipboard.writeText(snippet);
                    setDialerStatusMsg({ type: 'info', text: 'Copied embed script for your website footer!' });
                  }
                }}
                className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-800 font-bold border border-indigo-200 cursor-pointer"
              >
                Copy Website Widget
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* FLOATING AUDIO RECORDING PLAYER                                          */}
      {/* ========================================================================= */}
      {playingCallId && (() => {
        const call = calls.find(c => c.id === playingCallId);
        if (!call?.recordingUrl) return null;
        const audioSrc = authToken && !call.recordingUrl.includes('token=')
          ? `${call.recordingUrl}${call.recordingUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(authToken)}`
          : call.recordingUrl;
        return (
          <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white p-4 rounded-2xl shadow-2xl border border-purple-500/50 flex items-center gap-4 animate-slideUp">
            <div className="flex items-center gap-3">
              <span className="w-3 h-3 rounded-full bg-emerald-400 animate-ping" />
              <div>
                <p className="text-xs font-bold text-white">Playing Recording: {call.customerName || 'Call Audio'}</p>
                <p className="text-[10px] text-slate-400 font-mono">{maskPhoneDisplay(call.customerPhone)}</p>
              </div>
            </div>
            <audio
              controls
              autoPlay
              src={audioSrc}
              onEnded={() => setPlayingCallId(null)}
              className="h-8 max-w-xs"
            />
            <button
              onClick={() => setPlayingCallId(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* TRANSCRIPT INSPECTION MODAL                                              */}
      {/* ========================================================================= */}
      {selectedTranscriptCall && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-purple-200 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4 text-purple-600" />
                  Call Conversation Transcript: {selectedTranscriptCall.customerName || 'Customer'}
                </h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                  {maskPhoneDisplay(selectedTranscriptCall.customerPhone)} • {new Date(selectedTranscriptCall.startTime).toLocaleString()}
                </p>
              </div>
              <button
                onClick={() => setSelectedTranscriptCall(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 p-2 max-h-[60vh]">
              {selectedTranscriptCall.transcripts && selectedTranscriptCall.transcripts.length > 0 ? (
                selectedTranscriptCall.transcripts.map((t) => (
                  <div key={t.id} className={`flex flex-col ${t.sender === 'ai' ? 'items-start' : 'items-end'}`}>
                    <div className={`p-3 rounded-2xl max-w-[85%] text-xs ${t.sender === 'ai'
                      ? 'bg-purple-50 border border-purple-200 text-purple-950 shadow-2xs'
                      : 'bg-indigo-50 border border-indigo-200 text-indigo-950 shadow-2xs'
                      }`}>
                      <div className="flex items-center justify-between gap-4 text-[10px] font-bold text-slate-500 mb-1">
                        <span>{t.sender === 'ai' ? '🤖 KAIRA AI Specialist' : `👤 ${selectedTranscriptCall.customerName || 'Customer'}`}</span>
                        <span className="font-mono text-[9px]">{new Date(t.timestamp).toLocaleTimeString()}</span>
                      </div>
                      <p className="leading-relaxed">{t.text}</p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-slate-400 text-center py-8 italic text-xs">No transcripts recorded for this call.</p>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedTranscriptCall(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
