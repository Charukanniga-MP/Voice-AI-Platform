/**
 * Indian Mobile Phone Number Validation & Normalization Utility (Client-side)
 */

export const AUTHORIZED_TEST_NUMBERS = [
  { raw: '6382472844', formatted: '+91 63824 72844', label: 'Test Line 1' },
  { raw: '9486742400', formatted: '+91 94867 42400', label: 'Test Line 2' },
  { raw: '7603917808', formatted: '+91 76039 17808', label: 'Test Line 3' },
  { raw: '6369791130', formatted: '+91 63697 91130', label: 'Test Line 4' },
  { raw: '6374613641', formatted: '+91 63746 13641', label: 'Test Line 5' },
  { raw: '9361864634', formatted: '+91 93618 64634', label: 'Test Line 6' }
];

export const SUPPORTED_COUNTRY_CODES = [
  { code: '+91', country: 'India', flag: '🇮🇳', placeholder: '63824 72844', example: '10 digits (6-9)' },
  { code: '+1', country: 'United States / Canada', flag: '🇺🇸', placeholder: '202 555 0123', example: '10 digits' },
  { code: '+44', country: 'United Kingdom', flag: '🇬🇧', placeholder: '7911 123456', example: '10-11 digits' },
  { code: '+61', country: 'Australia', flag: '🇦🇺', placeholder: '412 345 678', example: '9 digits' },
  { code: '+65', country: 'Singapore', flag: '🇸🇬', placeholder: '8123 4567', example: '8 digits' },
  { code: '+971', country: 'United Arab Emirates', flag: '🇦🇪', placeholder: '50 123 4567', example: '9 digits' }
] as const;

export interface ClientPhoneValidation {
  isValid: boolean;
  normalizedNumber?: string;
  maskedNumber?: string;
  displayFormatted?: string;
  error?: string;
}

export function validateIndianMobile(input: string): ClientPhoneValidation {
  const raw = (input || '').trim();
  if (!raw) {
    return { isValid: false, error: 'Enter a 10-digit Indian mobile number.' };
  }

  let cleaned = raw.replace(/[\s\-().\t]/g, '');

  if (!/^\+?[0-9]+$/.test(cleaned)) {
    return { isValid: false, error: 'Only digits and optional leading +91 allowed.' };
  }

  if (cleaned.startsWith('+')) {
    cleaned = cleaned.substring(1);
  }

  while (cleaned.startsWith('9191') && cleaned.length > 12) {
    cleaned = cleaned.substring(2);
  }

  if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = cleaned.substring(1);
  }

  let nationalNumber = '';
  if (cleaned.startsWith('91')) {
    nationalNumber = cleaned.substring(2);
    if (nationalNumber.startsWith('0')) {
      nationalNumber = nationalNumber.substring(1);
    }
  } else {
    nationalNumber = cleaned;
  }

  if (nationalNumber.length !== 10) {
    return {
      isValid: false,
      error: `Requires 10 digits (currently ${nationalNumber.length}).`
    };
  }

  const firstDigit = nationalNumber.charAt(0);
  if (!['6', '7', '8', '9'].includes(firstDigit)) {
    return {
      isValid: false,
      error: `Indian mobile must start with 6, 7, 8, or 9 (got ${firstDigit}).`
    };
  }

  const normalizedNumber = `+91${nationalNumber}`;
  const maskedNumber = `+91 ${nationalNumber.slice(0, 5)} ****${nationalNumber.slice(-1)}`;
  const displayFormatted = `+91 ${nationalNumber.slice(0, 5)} ${nationalNumber.slice(5)}`;

  return {
    isValid: true,
    normalizedNumber,
    maskedNumber,
    displayFormatted
  };
}

export function maskPhoneDisplay(phone?: string | null): string {
  if (!phone) return '—';
  const clean = phone.replace(/[^\d+]/g, '');
  if (clean.startsWith('+91') && clean.length === 13) {
    return `+91 ${clean.slice(3, 8)} ****${clean.slice(-1)}`;
  }
  if (clean.length === 10) {
    return `+91 ${clean.slice(0, 5)} ****${clean.slice(-1)}`;
  }
  return clean.length > 4 ? `${clean.slice(0, 4)}****` : clean;
}

export function validatePhoneNumber(input: string, countryCode: string = '+91'): ClientPhoneValidation {
  const raw = (input || '').trim();
  if (!raw) {
    return { isValid: false, error: 'Enter a valid mobile phone number.' };
  }

  const code = (countryCode || '+91').trim();
  if (code === '+91' || (!countryCode && (raw.startsWith('+91') || raw.replace(/\D/g, '').length === 10))) {
    return validateIndianMobile(raw);
  }

  let cleaned = raw.replace(/[\s\-().\t]/g, '');
  if (!cleaned.startsWith('+')) {
    const prefix = code.startsWith('+') ? code : `+${code}`;
    cleaned = `${prefix}${cleaned.replace(/^0+/, '')}`;
  }

  if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    return {
      isValid: false,
      error: 'Invalid international phone format. Please enter a valid number (e.g. +1 202 555 0123).'
    };
  }

  const prefix = cleaned.slice(0, 4);
  const suffix = cleaned.slice(-2);
  const maskedNumber = `${prefix} **** ${suffix}`;
  const displayFormatted = cleaned;

  return {
    isValid: true,
    normalizedNumber: cleaned,
    maskedNumber,
    displayFormatted
  };
}
