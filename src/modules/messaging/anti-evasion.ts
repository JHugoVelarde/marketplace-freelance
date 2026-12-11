const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi;
const URL_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|wa\.me\/[^\s]+|t\.me\/[^\s]+)/gi;
const PHONE_REGEX = /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,4}[\s.-]?\d{4}/g;

export function sanitizePreContractMessage(body: string, isContractActive: boolean) {
  if (isContractActive) {
    return { sanitizedBody: body, hasBlockedContactInfo: false };
  }

  let blocked = false;
  const replaceAndFlag = (text: string, regex: RegExp, label: string) =>
    text.replace(regex, () => {
      blocked = true;
      return `[${label} oculto hasta fondear contrato]`;
    });

  let sanitized = replaceAndFlag(body, EMAIL_REGEX, "correo");
  sanitized = replaceAndFlag(sanitized, URL_REGEX, "enlace");
  sanitized = replaceAndFlag(sanitized, PHONE_REGEX, "teléfono");

  return { sanitizedBody: sanitized, hasBlockedContactInfo: blocked };
}
