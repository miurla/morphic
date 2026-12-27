import { DownloadError } from 'ai'
import { describe, expect, it } from 'vitest'

import { DeterministicPreparationError } from '@/lib/errors/deterministic-preparation-error'
import {
  createPublicErrorResponse,
  getPublicRateLimitDetails,
  serializePublicError,
  toPublicErrorPayload
} from '@/lib/errors/public-error'
import { serializeToolFailure, ToolFailureError } from '@/lib/errors/tool-error'

describe('public error mapping', () => {
  it('hides provider billing errors', () => {
    const payload = toPublicErrorPayload(
      new Error(
        'Billing hard limit has been reached for this OpenAI organization.'
      )
    )

    expect(payload.code).toBe('provider_billing')
    expect(payload.error).toBe('The AI service is currently unavailable.')
    expect(payload.error.toLowerCase()).not.toContain('billing')
    expect(payload.error.toLowerCase()).not.toContain('organization')
  })

  it('hides provider quota errors from nested JSON responses', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        error: {
          message:
            'You exceeded your current quota, please check your plan and billing details.',
          code: 'insufficient_quota'
        }
      })
    )

    expect(payload.code).toBe('provider_quota')
    expect(payload.error).toBe('The AI service is currently unavailable.')
    expect(payload.error.toLowerCase()).not.toContain('quota')
    expect(payload.error.toLowerCase()).not.toContain('billing')
  })

  it('does not treat unrelated log-in wording as user authentication', () => {
    const payload = toPublicErrorPayload(
      new Error('failed to log in to the database connection pool')
    )

    expect(payload.type).toBe('general')
    expect(payload.code).toBe('provider_unavailable')
    expect(payload.error).toBe(
      'We could not generate a response. Please try again.'
    )
  })

  it.each([
    ['an unreachable storage', { cause: new TypeError('fetch failed') }],
    ['an expired signature', { statusCode: 403, statusText: 'Forbidden' }],
    ['a missing object', { statusCode: 404, statusText: 'Not Found' }]
  ])('reports %s as an attachment problem', (_, reason) => {
    // A presigned URL names a credential, which reads like a provider's
    // complaint about an API key.
    const url =
      'https://s3.example.com/uploads/a.png?X-Amz-Credential=key&X-Amz-Signature=abc'

    const payload = toPublicErrorPayload(new DownloadError({ url, ...reason }))

    expect(payload.code).toBe('attachment_unavailable')
    expect(payload.type).toBe('general')
    expect(payload.error).toBe(
      'We could not load an attached file. Please try again, or attach it again.'
    )
    expect(JSON.stringify(payload)).not.toContain('s3.example.com')
  })

  it('hides provider API key configuration errors', () => {
    const payload = toPublicErrorPayload(
      new Error(
        "OpenAI API key is missing. Pass it using the 'apiKey' parameter."
      )
    )

    expect(payload.code).toBe('provider_auth')
    expect(payload.error).toBe(
      'The AI service is not configured correctly. Please try again later.'
    )
    expect(payload.error.toLowerCase()).not.toContain('api key')
  })

  it('preserves intentional app rate-limit payloads', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        error:
          'Daily limit for Adaptive mode reached. Please try again tomorrow, or continue in Quick mode.',
        remaining: 0,
        resetAt: 1767139200000,
        limit: 30,
        mode: 'adaptive'
      })
    )

    expect(payload.type).toBe('rate-limit')
    expect(payload.code).toBe('rate_limit')
    expect(payload.error).toBe(
      'Daily limit for Adaptive mode reached. Please try again tomorrow, or continue in Quick mode.'
    )
    expect(payload.mode).toBe('adaptive')
    expect(getPublicRateLimitDetails(payload)).toBe(
      'The limit resets at midnight UTC. You can continue using Quick mode without restrictions.'
    )
  })

  it('preserves monthly usage-limit payloads for the dedicated dialog', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        error: 'You have reached your monthly usage limit.',
        code: 'usage_limit',
        type: 'rate-limit',
        remaining: 0,
        resetAt: 1790784000000,
        limit: 100,
        reason: 'monthly',
        retryable: false
      })
    )

    expect(payload).toMatchObject({
      error: 'You have reached your monthly usage limit.',
      code: 'usage_limit',
      type: 'rate-limit',
      remaining: 0,
      resetAt: 1790784000000,
      limit: 100,
      reason: 'monthly',
      retryable: false
    })
    expect(getPublicRateLimitDetails(payload)).toBe(
      'Your monthly usage renews at the end of your current usage period.'
    )
  })

  it('preserves hourly usage-limit context without zeroing monthly usage', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        error: 'You have reached the hourly usage limit.',
        code: 'usage_limit',
        type: 'rate-limit',
        remaining: 80,
        resetAt: 1790812800000,
        retryAt: 1790730000000,
        reason: 'hourly',
        retryable: true
      })
    )

    expect(payload).toMatchObject({
      code: 'usage_limit',
      remaining: 80,
      reason: 'hourly',
      retryAt: 1790730000000,
      retryable: true
    })
  })

  it('maps guest limit payloads to the auth modal path', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        error: 'Please sign in to continue.',
        authRequired: true,
        remaining: 0,
        resetAt: 1767139200000,
        limit: 10
      })
    )

    expect(payload.type).toBe('auth')
    expect(payload.code).toBe('auth_required')
    expect(payload.authRequired).toBe(true)
    expect(payload.error).toBe('Please sign in to continue.')
    expect(payload.remaining).toBe(0)
    expect(payload.limit).toBe(10)
  })

  it('does not preserve raw text just because a parsed payload has a known code', () => {
    const payload = toPublicErrorPayload(
      JSON.stringify({
        code: 'rate_limit',
        error:
          'Provider rate_limit: internal tenant abc123 exceeded reserved capacity'
      })
    )

    expect(payload.type).toBe('rate-limit')
    expect(payload.code).toBe('rate_limit')
    expect(payload.error).toBe(
      'The AI service is receiving too many requests. Please try again shortly.'
    )
    expect(payload.error).not.toContain('tenant')
    expect(payload.error).not.toContain('abc123')
  })

  it('parses Error objects that contain public JSON payloads', () => {
    const payload = toPublicErrorPayload(
      new Error(
        JSON.stringify({
          error:
            'Sign in to use Adaptive mode. Quick mode remains available without an account.',
          mode: 'adaptive',
          authRequired: true
        })
      )
    )

    expect(payload.type).toBe('auth')
    expect(payload.code).toBe('auth_required')
    expect(payload.authRequired).toBe(true)
    expect(payload.error).toBe(
      'Sign in to use Adaptive mode. Quick mode remains available without an account.'
    )
  })

  it('maps context length errors to useful but sanitized copy', () => {
    const payload = toPublicErrorPayload(
      new Error(
        'This model has a maximum context length of 128000 tokens. Your messages resulted in 144000 tokens.'
      )
    )

    expect(payload.code).toBe('context_length')
    expect(payload.error).toBe(
      'This conversation is too long for the selected model. Start a new chat or shorten your message.'
    )
    expect(payload.error).not.toContain('144000')
  })

  it('gives attachment-specific guidance for context length errors', () => {
    const providerError = new Error('context_length_exceeded')
    const payload = toPublicErrorPayload(providerError, {
      hasLargeAttachments: true
    })

    expect(payload).toMatchObject({
      code: 'context_length',
      error:
        'These attachments are too large for the selected model. Send fewer files or include only the relevant pages.'
    })
    expect(
      toPublicErrorPayload(
        serializePublicError(providerError, {
          hasLargeAttachments: true
        })
      )
    ).toMatchObject(payload)
  })

  it('maps malformed 400 request messages to actionable copy', () => {
    const error = Object.assign(
      new Error(
        'Invalid body: failed to parse JSON value. Please check the value to ensure it is valid JSON. (Common errors include trailing commas, missing closing brackets, missing quotation marks, etc.)'
      ),
      { statusCode: 400 }
    )
    const payload = toPublicErrorPayload(error)

    expect(payload.code).toBe('malformed_request')
    expect(payload.error).toBe(
      'This conversation could not be sent to the model. Please start a new chat.'
    )
    expect(payload.details).toBe(
      'Retrying this message will fail the same way.'
    )
    expect(payload.retryable).toBe(false)
  })

  it('maps malformed 400 provider codes to actionable copy', () => {
    const error = Object.assign(new Error('Request failed'), {
      statusCode: 400,
      code: 'invalid_json'
    })
    const payload = toPublicErrorPayload(error)

    expect(payload.code).toBe('malformed_request')
    expect(payload.error).toBe(
      'This conversation could not be sent to the model. Please start a new chat.'
    )
    expect(payload.details).toBe(
      'Retrying this message will fail the same way.'
    )
    expect(payload.retryable).toBe(false)
  })

  it('keeps unrelated 400 errors on the bad request path', () => {
    const error = Object.assign(new Error('Request failed validation'), {
      statusCode: 400
    })
    const payload = toPublicErrorPayload(error)

    expect(payload.code).toBe('bad_request')
  })

  it('survives the serialize and reparse round trip the client performs', () => {
    const serialized = serializePublicError(
      Object.assign(new Error('Invalid body: failed to parse JSON value.'), {
        statusCode: 400
      })
    )
    const payload = toPublicErrorPayload(new Error(serialized))

    expect(payload.code).toBe('malformed_request')
    expect(payload.error).toBe(
      'This conversation could not be sent to the model. Please start a new chat.'
    )
    expect(payload.details).toBe(
      'Retrying this message will fail the same way.'
    )
    expect(payload.retryable).toBe(false)
  })

  it('maps deterministic preparation failures to non-retryable copy', () => {
    const payload = toPublicErrorPayload(
      new DeterministicPreparationError(
        'Unknown part type: private-user-content'
      )
    )

    expect(payload.code).toBe('malformed_request')
    expect(payload.error).toBe(
      'This conversation could not be sent to the model. Please start a new chat.'
    )
    expect(payload.details).toBe(
      'Retrying this message will fail the same way.'
    )
    expect(payload.retryable).toBe(false)
    expect(JSON.stringify(payload)).not.toContain('private-user-content')
  })

  it('preserves deterministic preparation copy through serialization', () => {
    const serialized = serializePublicError(
      new DeterministicPreparationError('No messages found')
    )
    const payload = toPublicErrorPayload(new Error(serialized))

    expect(payload.code).toBe('malformed_request')
    expect(payload.retryable).toBe(false)
  })

  it('does not trust a foreign deterministic preparation error name', () => {
    const payload = toPublicErrorPayload({
      name: 'DeterministicPreparationError',
      message: 'Unknown part type: private-user-content'
    })

    expect(payload.code).toBe('unknown')
    expect(payload.retryable).toBe(true)
    expect(payload.error).not.toContain('private-user-content')
  })

  it('does not honour a malformed_request code carrying foreign copy', () => {
    const payload = toPublicErrorPayload({
      error: 'Upstream said something we should not show verbatim.',
      code: 'malformed_request'
    })

    expect(payload.error).not.toBe(
      'Upstream said something we should not show verbatim.'
    )
  })

  it('keeps upstream "Invalid JSON response" fetch failures on the bad request path', () => {
    const payload = toPublicErrorPayload({
      error: 'Invalid JSON response',
      status: 400
    })

    expect(payload.code).toBe('bad_request')
  })

  it('does not map malformed request messages for non-400 errors', () => {
    const error = Object.assign(new Error('failed to parse JSON value'), {
      statusCode: 500
    })
    const payload = toPublicErrorPayload(error)

    expect(payload.code).not.toBe('malformed_request')
  })

  it('serializes public payloads for stream error chunks', () => {
    const serialized = serializePublicError(
      new Error('Redis timeout while saving stream results')
    )
    const payload = JSON.parse(serialized)

    expect(payload.code).toBe('provider_unavailable')
    expect(payload.error).toBe(
      'We could not generate a response. Please try again.'
    )
    expect(serialized).not.toContain('Redis timeout')
  })

  it('preserves serialized tool failure copy when parsing it again', () => {
    const serialized = serializeToolFailure(
      new ToolFailureError('fetch', 'HTTP 403: Forbidden')
    )
    const payload = toPublicErrorPayload(serialized)

    expect(payload.code).toBe('tool_failed')
    expect(payload.type).toBe('general')
    expect(payload.error).toBe('The page refused the request.')
  })

  it('does not preserve upstream copy that only claims the tool_failed code', () => {
    const error = new Error(
      JSON.stringify({
        code: 'tool_failed',
        error: 'connection to db-primary failed for user svc_admin'
      })
    )
    const payload = toPublicErrorPayload(error)

    expect(payload.error).not.toContain('svc_admin')
    expect(payload.error).not.toContain('db-primary')
  })

  it('keeps request-level 403 failures on the permission path', () => {
    const error = Object.assign(new Error('Request failed'), {
      statusCode: 403
    })
    const payload = toPublicErrorPayload(error)

    expect(payload.code).toBe('forbidden')
    expect(payload.error).toBe(
      'You do not have permission to access this resource.'
    )
  })

  it('creates JSON error responses without raw messages', async () => {
    const response = createPublicErrorResponse(
      new Error(
        'Database connection failed with password authentication error'
      ),
      { status: 500 }
    )

    expect(response.status).toBe(500)
    expect(response.headers.get('content-type')).toBe('application/json')

    const payload = await response.json()
    expect(payload.error).toBe(
      'We could not generate a response. Please try again.'
    )
    expect(JSON.stringify(payload).toLowerCase()).not.toContain('password')
  })

  it('handles circular thrown objects without crashing', () => {
    const circular: Record<string, unknown> = {
      reason: 'database password leak'
    }
    circular.self = circular

    const payload = toPublicErrorPayload(circular)

    expect(payload.type).toBe('general')
    expect(payload.error).toBe(
      'We could not generate a response. Please try again.'
    )
  })
})

describe('public error round trip', () => {
  const statusError = (message: string, statusCode: number) =>
    Object.assign(new Error(message), { statusCode })

  const cases: Array<[string, unknown]> = [
    ['forbidden', statusError('Forbidden', 403)],
    ['provider_auth', new Error('Incorrect API key provided')],
    ['auth_required', statusError('Unauthorized', 401)],
    [
      'attachment_unavailable',
      new DownloadError({
        url: 'https://s3.example.com/a.png?X-Amz-Credential=key',
        cause: new TypeError('fetch failed')
      })
    ],
    ['provider_billing', new Error('Billing hard limit has been reached')],
    ['provider_quota', new Error('insufficient_quota')],
    ['rate_limit', statusError('daily limit reached', 429)],
    ['provider_rate_limit', statusError('Rate limit exceeded', 429)],
    [
      'context_length',
      new Error(
        'Your input exceeds the context window of this model. Please adjust your input and try again.'
      )
    ],
    [
      'malformed_request',
      statusError('Invalid body: failed to parse JSON value', 400)
    ],
    ['bad_request', statusError('Request failed', 400)],
    ['provider_unavailable', statusError('Upstream failed', 503)],
    ['unknown', new Error('Unexpected failure')]
  ]

  it.each(cases)(
    'keeps the %s copy when the serialized payload is parsed again',
    (code, error) => {
      const first = toPublicErrorPayload(error)
      expect(first.code).toBe(code)

      const serialized = serializePublicError(error)
      for (const again of [
        toPublicErrorPayload(serialized),
        toPublicErrorPayload(new Error(serialized))
      ]) {
        expect(again.code).toBe(first.code)
        expect(again.error).toBe(first.error)
        expect(again.retryable).toBe(first.retryable)
        expect(again.details).toBe(first.details)
      }
    }
  )

  it('still hides a payload that only borrows a public code', () => {
    const payload = toPublicErrorPayload(
      new Error(
        JSON.stringify({
          error: 'Upstream detail for account secret-123',
          code: 'context_length'
        })
      )
    )

    expect(payload.code).toBe('context_length')
    expect(payload.error).not.toContain('secret-123')
  })
})
