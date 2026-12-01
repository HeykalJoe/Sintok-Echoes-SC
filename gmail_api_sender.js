const nodemailer = require('nodemailer');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

function createRequestError(prefix, status) {
  const error = new Error(`${prefix} request failed with HTTP ${status}.`);
  error.code = `${prefix}_${status}`;
  error.statusCode = status;
  return error;
}

function createGmailApiSender({
  clientId,
  clientSecret,
  refreshToken,
  fetchImpl = globalThis.fetch,
  messageTransport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix'
  }),
  now = Date.now
} = {}) {
  let cachedToken;
  let tokenExpiresAt = 0;
  let tokenRequest;

  async function getAccessToken() {
    if (!clientId || !clientSecret || !refreshToken) {
      const error = new Error('Gmail API OAuth credentials are not configured.');
      error.code = 'GMAIL_API_NOT_CONFIGURED';
      throw error;
    }

    if (cachedToken && tokenExpiresAt > now() + 30000) return cachedToken;
    if (tokenRequest) return tokenRequest;

    tokenRequest = (async () => {
      let response;
      try {
        response = await fetchImpl(TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: refreshToken,
            grant_type: 'refresh_token'
          }).toString()
        });
      } catch (cause) {
        throw createNetworkError('GOOGLE_OAUTH', cause);
      }

      if (!response.ok) throw createRequestError('GOOGLE_OAUTH', response.status);

      const tokenData = await response.json();
      if (!tokenData.access_token) {
        const error = new Error('Google OAuth response did not contain an access token.');
        error.code = 'GOOGLE_OAUTH_INVALID_RESPONSE';
        throw error;
      }

      cachedToken = tokenData.access_token;
      tokenExpiresAt = now() + (Number(tokenData.expires_in) || 3600) * 1000;
      return cachedToken;
    })();

    try {
      return await tokenRequest;
    } finally {
      tokenRequest = null;
    }
  }

  async function sendMail(mailOptions) {
    const accessToken = await getAccessToken();
    const composedMessage = await messageTransport.sendMail(mailOptions);
    const raw = Buffer.from(composedMessage.message).toString('base64url');
    let response;
    try {
      response = await fetchImpl(SEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ raw })
      });
    } catch (cause) {
      throw createNetworkError('GMAIL_API', cause);
    }

    if (!response.ok) throw createRequestError('GMAIL_API', response.status);

    const result = await response.json();
    if (!result.id) {
      const error = new Error('Gmail API response did not contain a message ID.');
      error.code = 'GMAIL_API_INVALID_RESPONSE';
      throw error;
    }

    return { messageId: result.id };
  }

  return { sendMail };
}

function createNetworkError(prefix, cause) {
  const error = new Error(`${prefix} network request failed.`);
  error.code = cause && cause.cause && cause.cause.code
    ? `${prefix}_${cause.cause.code}`
    : `${prefix}_NETWORK_ERROR`;
  return error;
}

module.exports = { createGmailApiSender };
