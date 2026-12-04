const apiKey = process.env.RESEND_API_KEY
const sender = process.env.STAFF_EMAIL_FROM
const appUrl = process.env.BETTER_AUTH_URL

export const staffMailReady = Boolean(apiKey && sender && appUrl)

export function staffLink(path: string, token: string) {
  const link = new URL(path, appUrl)
  link.hash = new URLSearchParams({ token }).toString()
  return link.href
}

export async function sendStaffMail(to: string, subject: string, message: string) {
  if (!staffMailReady) throw new Error('Staff email is not configured')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: sender, to: [to], subject, text: message }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`Staff email delivery failed (${response.status})`)
}
