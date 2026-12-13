export const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
export const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const isNonEmptyStringArray = (value) => (
  Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString)
);

export function issue(code, path, message) {
  return { code, path, message };
}
