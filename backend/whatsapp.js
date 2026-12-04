/**
 * NISAR DIGITAL SERVICES - WhatsApp Cloud API helper
 *
 * Place this file in: backend/whatsapp.js
 *
 * Required backend environment variables (configure privately in Render):
 *   WHATSAPP_ACCESS_TOKEN
 *   WHATSAPP_PHONE_NUMBER_ID
 *
 * Optional:
 *   WHATSAPP_GRAPH_API_VERSION (defaults to v23.0)
 *
 * This helper sends approved WhatsApp message templates only.
 * Never pass passwords, OTPs, access tokens, or other secrets as template values.
 */

const GRAPH_API_VERSION =
  process.env.WHATSAPP_GRAPH_API_VERSION || "v23.0";

function getConfig() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (!accessToken || !phoneNumberId) {
    throw new Error(
      "WhatsApp is not configured: set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID."
    );
  }

  return { accessToken, phoneNumberId };
}

/**
 * Send an approved WhatsApp template.
 *
 * @param {Object} options
 * @param {string} options.to Recipient phone number in international format,
 *   digits only (for example, India: 91XXXXXXXXXX).
 * @param {string} options.templateName Exact approved Meta template name.
 * @param {string} [options.languageCode="en"] Approved template language code.
 * @param {string[]} [options.bodyParameters=[]] Text values for {{1}}, {{2}}, etc.
 * @returns {Promise<Object>} Meta API response.
 */
async function sendWhatsAppTemplate({
  to,
  templateName,
  languageCode = "en",
  bodyParameters = [],
}) {
  if (!to || !/^[1-9]\d{7,14}$/.test(String(to))) {
    throw new Error("Recipient number must be in international format, digits only.");
  }

  if (!templateName || typeof templateName !== "string") {
    throw new Error("A valid approved WhatsApp templateName is required.");
  }

  if (!Array.isArray(bodyParameters)) {
    throw new Error("bodyParameters must be an array of strings.");
  }

  const { accessToken, phoneNumberId } = getConfig();

  const components = bodyParameters.length
    ? [
        {
          type: "body",
          parameters: bodyParameters.map((value) => ({
            type: "text",
            text: String(value),
          })),
        },
      ]
    : [];

  const response = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: String(to),
        type: "template",
        template: {
          name: templateName,
          language: { code: languageCode },
          ...(components.length ? { components } : {}),
        },
      }),
    }
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail = result?.error?.message || `WhatsApp API error (${response.status})`;
    throw new Error(detail);
  }

  return result;
}

module.exports = {
  sendWhatsAppTemplate,
};
