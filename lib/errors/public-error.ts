import { DeterministicPreparationError } from './deterministic-preparation-error'
import { isToolFailureMessage } from './tool-error'

export type PublicErrorType = 'rate-limit' | 'auth' | 'forbidden' | 'general'

export type PublicErrorCode =
  | 'attachment_unavailable'
  | 'auth_required'
  | 'bad_request'
  | 'context_length'
  | 'duplicate_attempt'
  | 'forbidden'
  | 'malformed_request'
  | 'model_unavailable'
  | 'provider_auth'
  | 'provider_billing'
  | 'provider_quota'
  | 'provider_rate_limit'
  | 'provider_unavailable'
  | 'rate_limit'
  | 'tool_failed'
  | 'unknown'
  | 'usage_limit'

export type PublicErrorPayload = {
  error: string
  code: PublicErrorCode
  type: PublicErrorType
  details?: string
  retryable?: boolean
  authRequired?: boolean
  resetAt?: number
  remaining?: number
  limit?: number
  mode?: string
  reason?: 'monthly' | 'hourly'
  retryAt?: number
}

type PublicErrorOptions = {
  status?: number
  fallbackMessage?: string
  hasLargeAttachments?: boolean
}

type ErrorSnapshot = {
  message: string
  statusCode?: number
  code?: string | number
  name?: string
}

const DEFAULT_PUBLIC_ERROR_MESSAGE =
  'We could not generate a response. Please try again.'

const MALFORMED_REQUEST_MESSAGE =
  'This conversation could not be sent to the model. Please start a new chat.'

const MALFORMED_REQUEST_DETAILS =
  'Retrying this message will fail the same way.'

const ATTACHMENT_UNAVAILABLE_MESSAGE =
  'We could not load an attached file. Please try again, or attach it again.'
const FORBIDDEN_MESSAGE = 'You do not have permission to access this resource.'
const PROVIDER_AUTH_MESSAGE =
  'The AI service is not configured correctly. Please try again later.'
const AUTH_REQUIRED_MESSAGE = 'Please sign in to continue.'
const PROVIDER_BILLING_MESSAGE = 'The AI service is currently unavailable.'
const DAILY_LIMIT_MESSAGE =
  'You have reached your daily chat limit. Please try again tomorrow.'
const PROVIDER_RATE_LIMIT_MESSAGE =
  'The AI service is receiving too many requests. Please try again shortly.'
const CONTEXT_LENGTH_MESSAGE =
  'This conversation is too long for the selected model. Start a new chat or shorten your message.'
const CONTEXT_LENGTH_ATTACHMENT_MESSAGE =
  'These attachments are too large for the selected model. Send fewer files or include only the relevant pages.'
const MODEL_UNAVAILABLE_MESSAGE =
  'The selected model is unavailable. Please choose another model.'
const BAD_REQUEST_MESSAGE = 'The request could not be processed.'

// The fixed copy classifyError writes for each code. A payload carrying one of
// these is this module's own output, so a second pass keeps it.
const OWN_PUBLIC_MESSAGES: Partial<Record<PublicErrorCode, string>> = {
  attachment_unavailable: ATTACHMENT_UNAVAILABLE_MESSAGE,
  forbidden: FORBIDDEN_MESSAGE,
  provider_auth: PROVIDER_AUTH_MESSAGE,
  auth_required: AUTH_REQUIRED_MESSAGE,
  provider_billing: PROVIDER_BILLING_MESSAGE,
  provider_quota: PROVIDER_BILLING_MESSAGE,
  rate_limit: DAILY_LIMIT_MESSAGE,
  provider_rate_limit: PROVIDER_RATE_LIMIT_MESSAGE,
  context_length: CONTEXT_LENGTH_MESSAGE,
  model_unavailable: MODEL_UNAVAILABLE_MESSAGE,
  malformed_request: MALFORMED_REQUEST_MESSAGE,
  bad_request: BAD_REQUEST_MESSAGE
}

const PUBLIC_ERROR_CODES: ReadonlySet<string> = new Set([
  'attachment_unavailable',
  'auth_required',
  'bad_request',
  'context_length',
  'duplicate_attempt',
  'forbidden',
  'malformed_request',
  'model_unavailable',
  'provider_auth',
  'provider_billing',
  'provider_quota',
  'provider_rate_limit',
  'provider_unavailable',
  'rate_limit',
  'tool_failed',
  'unknown',
  'usage_limit'
])

const PUBLIC_ERROR_TYPES: ReadonlySet<string> = new Set([
  'rate-limit',
  'auth',
  'forbidden',
  'general'
])

const BILLING_PATTERNS = [
  /\bbilling\b/i,
  /\bcredits?\b/i,
  /\bpayment\b/i,
  /\bsubscription\b/i,
  /\bbalance\b/i,
  /insufficient[_\s-]?quota/i,
  /insufficient[_\s-]?credit/i,
  /exceeded your current quota/i,
  /quota exceeded/i
]

const PROVIDER_AUTH_PATTERNS = [
  /\bapi[_\s-]?key\b/i,
  /\baccess token\b/i,
  /\bbearer token\b/i,
  /\bcredential/i,
  /\binvalid key\b/i,
  /\bmissing key\b/i,
  /\bincorrect api key\b/i
]

const AUTH_REQUIRED_PATTERNS = [
  /authentication required/i,
  /not authenticated/i,
  /please sign in/i,
  /sign in to/i,
  /\blog ?in to (your )?account\b/i,
  /\blog ?in to continue\b/i
]

const RATE_LIMIT_PATTERNS = [
  /\brate[_\s-]?limit/i,
  /too many requests/i,
  /daily limit/i,
  /\b429\b/
]

const CONTEXT_LENGTH_PATTERNS = [
  /context[_\s-]?length/i,
  /context length/i,
  /context window/i,
  /maximum context/i,
  /token limit/i,
  /too many tokens/i
]

// Matched against the provider's own signature only: the prose form
// "Invalid JSON response" is an upstream-fetch message, not this failure.
const MALFORMED_REQUEST_PATTERNS = [
  /failed to parse JSON/i,
  /\binvalid_json\b/i
]

const MODEL_UNAVAILABLE_PATTERNS = [
  /model .*not found/i,
  /no such model/i,
  /model .*unavailable/i,
  /unsupported model/i
]

const SYSTEM_PATTERNS = [
  /internal server error/i,
  /service unavailable/i,
  /bad gateway/i,
  /gateway timeout/i,
  /database/i,
  /redis/i,
  /postgres/i,
  /supabase/i,
  /stack/i,
  /trace/i,
  /exception/i
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function asPublicErrorCode(value: unknown): PublicErrorCode | undefined {
  return typeof value === 'string' && PUBLIC_ERROR_CODES.has(value)
    ? (value as PublicErrorCode)
    : undefined
}

function asPublicErrorType(value: unknown): PublicErrorType | undefined {
  return typeof value === 'string' && PUBLIC_ERROR_TYPES.has(value)
    ? (value as PublicErrorType)
    : undefined
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

function getNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function getUsageLimitReason(value: unknown): 'monthly' | 'hourly' | undefined {
  return value === 'monthly' || value === 'hourly' ? value : undefined
}

function matchesAny(value: string, patterns: RegExp[]): boolean {
  return patterns.some(pattern => pattern.test(value))
}

function extractJsonCandidate(value: string): unknown | null {
  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    return JSON.parse(trimmed)
  } catch {
    // AI SDK sometimes wraps a JSON response body in Error(message). Keep a
    // conservative fallback for messages that include that body with prefixes.
  }

  const match = trimmed.match(/\{[\s\S]*\}/)
  if (!match) return null

  try {
    return JSON.parse(match[0])
  } catch {
    return null
  }
}

function extractNestedMessage(
  value: Record<string, unknown>
): string | undefined {
  const topLevelError = getString(value.error)
  if (topLevelError) return topLevelError

  const topLevelMessage = getString(value.message)
  if (topLevelMessage) return topLevelMessage

  if (isRecord(value.error)) {
    return getString(value.error.message)
  }
}

function safeStringifyRecord(value: Record<string, unknown>): string {
  try {
    return JSON.stringify(value, Object.keys(value).sort())
  } catch {
    return String(value)
  }
}

function snapshotError(error: unknown): ErrorSnapshot {
  if (typeof error === 'string') {
    return { message: error }
  }

  if (error instanceof Error) {
    const record = error as Error & Record<string, unknown>
    return {
      message: error.message,
      statusCode:
        getNumber(record.statusCode) ??
        getNumber(record.status) ??
        getNumber(record.cause),
      code:
        (typeof record.code === 'string' || typeof record.code === 'number'
          ? record.code
          : undefined) ??
        (isRecord(record.data) &&
        (typeof record.data.code === 'string' ||
          typeof record.data.code === 'number')
          ? record.data.code
          : undefined),
      name: error.name
    }
  }

  if (isRecord(error)) {
    return {
      message: extractNestedMessage(error) ?? safeStringifyRecord(error),
      statusCode: getNumber(error.statusCode) ?? getNumber(error.status),
      code:
        typeof error.code === 'string' || typeof error.code === 'number'
          ? error.code
          : undefined,
      name: getString(error.name)
    }
  }

  return { message: String(error) }
}

function typeForCode(code: PublicErrorCode): PublicErrorType {
  switch (code) {
    case 'auth_required':
      return 'auth'
    case 'forbidden':
      return 'forbidden'
    case 'provider_rate_limit':
    case 'rate_limit':
    case 'usage_limit':
      return 'rate-limit'
    default:
      return 'general'
  }
}

function classifyError(snapshot: ErrorSnapshot, fallbackMessage?: string) {
  const message = snapshot.message
  const status = snapshot.statusCode
  const combined = [message, snapshot.code, snapshot.name]
    .filter(value => value !== undefined)
    .join(' ')

  if (status === 403 || /\bforbidden\b/i.test(combined)) {
    return {
      code: 'forbidden' as const,
      type: 'forbidden' as const,
      error: FORBIDDEN_MESSAGE,
      retryable: false
    }
  }

  if (matchesAny(combined, PROVIDER_AUTH_PATTERNS)) {
    return {
      code: 'provider_auth' as const,
      type: 'general' as const,
      error: PROVIDER_AUTH_MESSAGE,
      retryable: false
    }
  }

  if (status === 401 || matchesAny(combined, AUTH_REQUIRED_PATTERNS)) {
    return {
      code: 'auth_required' as const,
      type: 'auth' as const,
      error: AUTH_REQUIRED_MESSAGE,
      retryable: false,
      authRequired: true
    }
  }

  if (matchesAny(combined, BILLING_PATTERNS)) {
    return {
      code: /quota/i.test(combined)
        ? ('provider_quota' as const)
        : ('provider_billing' as const),
      type: 'general' as const,
      error: PROVIDER_BILLING_MESSAGE,
      retryable: false
    }
  }

  if (status === 429 || matchesAny(combined, RATE_LIMIT_PATTERNS)) {
    const isDailyLimit = /daily limit/i.test(combined)
    return {
      code: isDailyLimit
        ? ('rate_limit' as const)
        : ('provider_rate_limit' as const),
      type: 'rate-limit' as const,
      error: isDailyLimit ? DAILY_LIMIT_MESSAGE : PROVIDER_RATE_LIMIT_MESSAGE,
      details: isDailyLimit
        ? 'The limit resets at midnight UTC.'
        : 'Please wait a moment before trying again.',
      retryable: !isDailyLimit
    }
  }

  if (matchesAny(combined, CONTEXT_LENGTH_PATTERNS)) {
    return {
      code: 'context_length' as const,
      type: 'general' as const,
      error: CONTEXT_LENGTH_MESSAGE,
      retryable: false
    }
  }

  if (matchesAny(combined, MODEL_UNAVAILABLE_PATTERNS)) {
    return {
      code: 'model_unavailable' as const,
      type: 'general' as const,
      error: MODEL_UNAVAILABLE_MESSAGE,
      retryable: false
    }
  }

  if (status === 400 && matchesAny(combined, MALFORMED_REQUEST_PATTERNS)) {
    return {
      code: 'malformed_request' as const,
      type: 'general' as const,
      error: MALFORMED_REQUEST_MESSAGE,
      details: MALFORMED_REQUEST_DETAILS,
      retryable: false
    }
  }

  if (status === 400) {
    return {
      code: 'bad_request' as const,
      type: 'general' as const,
      error: fallbackMessage ?? BAD_REQUEST_MESSAGE,
      retryable: false
    }
  }

  if (
    status === 503 ||
    status === 502 ||
    status === 504 ||
    matchesAny(combined, SYSTEM_PATTERNS)
  ) {
    return {
      code: 'provider_unavailable' as const,
      type: 'general' as const,
      error: fallbackMessage ?? DEFAULT_PUBLIC_ERROR_MESSAGE,
      retryable: true
    }
  }

  return {
    code: 'unknown' as const,
    type: 'general' as const,
    error: fallbackMessage ?? DEFAULT_PUBLIC_ERROR_MESSAGE,
    retryable: true
  }
}

/**
 * A `tool_failed` code alone is not proof of provenance: an upstream error
 * whose own text happens to be JSON reaches this same parser, and honouring
 * the code would hand that text straight to the client. Only copy this module
 * knows it produced is preserved.
 */
function isToolFailurePayload(message: string, code: PublicErrorCode): boolean {
  return code === 'tool_failed' && isToolFailureMessage(message)
}

/**
 * The client re-parses the serialized payload, and that second pass carries
 * neither the provider status nor its signature, so the copy would fall back to
 * the generic retry message while retryable and details still described the
 * original failure. Only this module's own copy is honoured, for the same
 * provenance reason as `isToolFailurePayload`.
 */
function isOwnPublicPayload(message: string, code: PublicErrorCode): boolean {
  return (
    OWN_PUBLIC_MESSAGES[code] === message ||
    (code === 'context_length' && message === CONTEXT_LENGTH_ATTACHMENT_MESSAGE)
  )
}

function isIntentionalPublicPayload(
  value: Record<string, unknown>,
  code: PublicErrorCode
): boolean {
  return (
    Boolean(value.authRequired) ||
    getNumber(value.resetAt) !== undefined ||
    getNumber(value.remaining) !== undefined ||
    (code === 'rate_limit' && getString(value.mode) !== undefined)
  )
}

function fromParsedPayload(
  value: Record<string, unknown>,
  options: PublicErrorOptions
): PublicErrorPayload | null {
  const message = extractNestedMessage(value)
  if (!message) return null

  const status = getNumber(value.status) ?? options.status
  const classification = classifyError(
    {
      message,
      statusCode: status,
      code: getString(value.code) ?? getString(value.errorCode),
      name: getString(value.name)
    },
    options.fallbackMessage
  )
  const code = asPublicErrorCode(value.code) ?? classification.code
  const type = asPublicErrorType(value.type) ?? typeForCode(code)
  const preserveMessage =
    isIntentionalPublicPayload(value, code) ||
    isToolFailurePayload(message, code) ||
    isOwnPublicPayload(message, code)

  return {
    error: preserveMessage ? message : classification.error,
    code,
    type,
    details: getString(value.details) ?? classification.details,
    retryable:
      typeof value.retryable === 'boolean'
        ? value.retryable
        : classification.retryable,
    authRequired:
      typeof value.authRequired === 'boolean'
        ? value.authRequired
        : classification.authRequired,
    resetAt: getNumber(value.resetAt),
    remaining: getNumber(value.remaining),
    limit: getNumber(value.limit),
    mode: getString(value.mode),
    reason: getUsageLimitReason(value.reason),
    retryAt: getNumber(value.retryAt)
  }
}

export function toPublicErrorPayload(
  error: unknown,
  options: PublicErrorOptions = {}
): PublicErrorPayload {
  if (error instanceof DeterministicPreparationError) {
    return {
      error: MALFORMED_REQUEST_MESSAGE,
      code: 'malformed_request',
      type: 'general',
      details: MALFORMED_REQUEST_DETAILS,
      retryable: false
    }
  }

  // The AI SDK failed to download a file for the model. Told by name, because
  // its message quotes the file's URL, and the X-Amz-Credential of a presigned
  // one would pass for a provider rejecting its API key.
  if (error instanceof Error && error.name === 'AI_DownloadError') {
    return {
      error: ATTACHMENT_UNAVAILABLE_MESSAGE,
      code: 'attachment_unavailable',
      type: 'general',
      retryable: true
    }
  }

  if (typeof error === 'string') {
    const parsed = extractJsonCandidate(error)
    if (isRecord(parsed)) {
      const payload = fromParsedPayload(parsed, options)
      if (payload) return payload
    }
  } else if (error instanceof Error) {
    const parsed = extractJsonCandidate(error.message)
    if (isRecord(parsed)) {
      const payload = fromParsedPayload(parsed, options)
      if (payload) return payload
    }
  } else if (isRecord(error)) {
    const payload = fromParsedPayload(error, options)
    if (payload) return payload
  }

  const snapshot = snapshotError(error)
  const classification = classifyError(
    { ...snapshot, statusCode: snapshot.statusCode ?? options.status },
    options.fallbackMessage
  )

  if (classification.code === 'context_length' && options.hasLargeAttachments) {
    classification.error = CONTEXT_LENGTH_ATTACHMENT_MESSAGE
  }

  return {
    error: classification.error,
    code: classification.code,
    type: classification.type,
    details: classification.details,
    retryable: classification.retryable,
    authRequired: classification.authRequired
  }
}

export function serializePublicError(
  error: unknown,
  options: PublicErrorOptions = {}
): string {
  return JSON.stringify(toPublicErrorPayload(error, options))
}

export function createPublicErrorResponse(
  error: unknown,
  init: ResponseInit & PublicErrorOptions = {}
): Response {
  const { fallbackMessage, status = 500, ...responseInit } = init
  return new Response(
    serializePublicError(error, { fallbackMessage, status }),
    {
      ...responseInit,
      status,
      headers: {
        'Content-Type': 'application/json',
        ...Object.fromEntries(new Headers(responseInit.headers).entries())
      }
    }
  )
}

export function getPublicRateLimitDetails(error: PublicErrorPayload): string {
  if (error.code === 'usage_limit' && error.reason === 'hourly') {
    return 'The hourly usage guard resets at the start of the next UTC hour.'
  }

  if (error.code === 'usage_limit') {
    return 'Your monthly usage renews at the end of your current usage period.'
  }

  if (error.mode === 'adaptive') {
    return 'The limit resets at midnight UTC. You can continue using Quick mode without restrictions.'
  }

  if (error.details) return error.details

  if (error.code === 'provider_rate_limit') {
    return 'Please wait a moment before trying again.'
  }

  return 'The limit resets at midnight UTC.'
}
