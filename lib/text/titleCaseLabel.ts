const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

/** Capitalize the first Latin letter of each word. Arabic text and numbers stay unchanged. */
export function toTitleCaseLabel(value: string): string {
  return value.replace(/[^\s]+/g, (token) => {
    if (ARABIC_RE.test(token)) return token;
    const index = token.search(/[A-Za-z]/);
    if (index < 0) return token;
    return `${token.slice(0, index)}${token.charAt(index).toUpperCase()}${token.slice(index + 1)}`;
  });
}

export function toTitleCaseLabelTrimmed(value: string | null | undefined): string {
  return toTitleCaseLabel(value ?? '').trim();
}
