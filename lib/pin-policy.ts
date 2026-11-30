export const PIN_MIN_LENGTH_NEW = 6
export const PIN_MAX_LENGTH = 128

const COMMON = new Set([
  '123456', '1234567', '12345678', '123456789', '654321', '000000', '111111', '121212', '112233',
  '123123', '123321', '696969', '159753', 'password', 'passw0rd', 'qwerty', 'qwerty123', 'letmein',
  'admin123', 'welcome', 'iloveyou',
])

/**
 * Rules for a NEW PIN (existing 4+ character PINs keep working until their owner changes them).
 * Returns an error message, or null when the PIN is acceptable.
 */
export function validateNewPin(pin: string): string | null {
  if (pin.length < PIN_MIN_LENGTH_NEW) return `PIN must be at least ${PIN_MIN_LENGTH_NEW} characters`
  if (pin.length > PIN_MAX_LENGTH) return `PIN must be at most ${PIN_MAX_LENGTH} characters`
  if (new Set(pin).size === 1) return 'PIN cannot be a single repeated character'
  const codes = Array.from(pin).map((c) => c.charCodeAt(0))
  const step = codes[1] - codes[0]
  if ((step === 1 || step === -1) && codes.every((c, i) => i === 0 || c - codes[i - 1] === step)) {
    return 'PIN cannot be a simple sequence like 123456'
  }
  if (COMMON.has(pin.toLowerCase())) return 'PIN is too common, choose another one'
  return null
}

/** Sanity limits for a PIN that is only being checked (not set). */
export function validatePinInput(pin: unknown): pin is string {
  return typeof pin === 'string' && pin.length >= 4 && pin.length <= PIN_MAX_LENGTH
}
