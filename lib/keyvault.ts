/** Azure's rules for a Key Vault secret, told while typing. The backend checks them again. Empty means no problem. */
export function secretNameProblem(name: string) {
  return /^[A-Za-z0-9-]{1,127}$/.test(name) ? "" : "Use letters, digits and hyphens only. Spaces, dots and underscores are not allowed.";
}

export function secretValueProblem(value: string) {
  if (!value.trim()) return "Enter a value.";
  return new TextEncoder().encode(value).length > 25 * 1024 ? "The value is larger than 25 KB, the most Key Vault accepts." : "";
}
