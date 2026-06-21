export interface PiiOptions {
  /** Extra field names to redact, added to the built-in defaults. */
  fields?: string[];
  /**
   * Whether to redact the built-in default field set (passwords, tokens,
   * cookies, etc.) in addition to `fields`. Set false to redact only `fields`.
   * @default true
   */
  redactDefaults?: boolean;
}
