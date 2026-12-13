import { themeSets, LEVELS, contrastRatio, parseColor, resolveColorReference } from './contrast.mjs';
import { isRecord, isNonEmptyString, issue } from './plan-fields.mjs';

// Contrast is a design decision, not a rendered surprise: a declared pair that misses its
// target fails the plan before any implementation exists.
export function validateContrastPairs(designIntent, project, errors, warnings) {
  const level = designIntent.contrastLevel ?? 'AA';
  if (designIntent.contrastLevel !== undefined && level !== 'AA' && level !== 'AAA') {
    errors.push(issue('invalid-contrast-level', '/designIntent/contrastLevel', 'designIntent.contrastLevel must be AA or AAA.'));
    return;
  }

  const pairs = designIntent.contrastPairs;
  if (pairs === undefined) {
    if (designIntent.tokens !== undefined) {
      warnings.push(issue(
        'contrast-pairs-missing',
        '/designIntent/contrastPairs',
        'Declare the color pairs this page must verify, so contrast is decided before implementation.',
      ));
    }
    return;
  }

  if (!Array.isArray(pairs) || pairs.length === 0) {
    errors.push(issue('invalid-contrast-pairs', '/designIntent/contrastPairs', 'contrastPairs must be a non-empty array.'));
    return;
  }

  const themes = themeSets(project?.designTokens);
  const seen = new Set();

  pairs.forEach((pair, index) => {
    const path = `/designIntent/contrastPairs/${index}`;
    if (!isRecord(pair)) {
      errors.push(issue('invalid-contrast-pair', path, 'Each contrast pair must be an object.'));
      return;
    }
    for (const field of ['foreground', 'background']) {
      if (!isNonEmptyString(pair[field])) {
        errors.push(issue('contrast-pair-field-required', `${path}/${field}`, `contrastPairs[].${field} is required.`));
      }
    }
    const kind = pair.kind ?? 'text';
    if (kind !== 'text' && kind !== 'large' && kind !== 'ui') {
      errors.push(issue('invalid-contrast-kind', `${path}/kind`, 'contrastPairs[].kind must be text, large, or ui.'));
      return;
    }
    if (!isNonEmptyString(pair.foreground) || !isNonEmptyString(pair.background)) return;

    const key = `${pair.foreground}|${pair.background}|${kind}`;
    if (seen.has(key)) warnings.push(issue('duplicate-contrast-pair', path, 'Duplicate contrast pair.'));
    seen.add(key);

    for (const {name, variables} of themes) {
      const label = name === 'default' ? '' : '[' + name + '] ';
      const foreground = resolveColorReference(pair.foreground, variables);
      const background = resolveColorReference(pair.background, variables);
      if (!foreground.value || !background.value) {
        const missing = [
          foreground.value ? null : `${pair.foreground} (${foreground.reason})`,
          background.value ? null : `${pair.background} (${background.reason})`,
        ].filter(Boolean).join(', ');
        if (variables.length === 0) {
          warnings.push(issue('contrast-unverified', path, `${label}Could not resolve ${missing} without project tokens; pass --root to verify.`));
        } else {
          errors.push(issue('contrast-token-not-found', path, `${label}Could not resolve ${missing} from the project's theme tokens.`));
        }
        continue;
      }

      try {
        const ratio = contrastRatio(parseColor(foreground.value), parseColor(background.value));
        const required = LEVELS[level][kind];
        if (ratio + 1e-9 < required) {
          errors.push(issue(
            'contrast-below-target',
            path,
            `${label}${pair.foreground} on ${pair.background} is ${ratio.toFixed(2)}:1, below the ${required}:1 ${level} ${kind} target.`,
          ));
        }
      } catch (error) {
        errors.push(issue('contrast-unparseable', path, `${label}Could not evaluate contrast: ${error.message}`));
      }
    }
  });
}
