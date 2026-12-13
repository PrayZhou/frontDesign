import { isRecord, isNonEmptyString, isNonEmptyStringArray, issue } from './plan-fields.mjs';
import { isReadingPurpose } from './visual-intent.mjs';

const emotionalCarrierLayers = new Set(['visual', 'content', 'interaction', 'structure', 'brand']);
const emotionalSources = new Set(['user-provided', 'inferred']);
const genericEmotionalTerms = new Set([
  '高级', '高级感', '现代', '现代感', '漂亮', '好看', '有质感', '质感', '令人惊艳', '惊艳',
  '简约', '简洁', '精致', '大气',
  'premium', 'modern', 'beautiful', 'stunning', 'clean', 'sleek',
  'minimal', 'minimalist', 'elegant', 'polished', 'simple',
]);

const styleProfileSections = ['shape', 'material', 'interaction'];

export function validateStyleDirections(designIntent, errors, warnings) {
  const hasDirections = designIntent.styleDirections !== undefined;
  const hasSelection = designIntent.selectedStyleDirection !== undefined;

  if (!hasDirections && !hasSelection) return;

  if (!Array.isArray(designIntent.styleDirections) || designIntent.styleDirections.length < 2) {
    errors.push(issue(
      'style-directions-required',
      '/designIntent/styleDirections',
      'styleDirections must contain at least two direction candidates.',
    ));
    return;
  }

  const ids = new Map();
  let selected;
  designIntent.styleDirections.forEach((direction, index) => {
    const path = `/designIntent/styleDirections/${index}`;
    if (!isRecord(direction)) {
      errors.push(issue('invalid-style-direction', path, 'Each style direction must be an object.'));
      return;
    }
    for (const field of ['id', 'name', 'description']) {
      if (!isNonEmptyString(direction[field])) {
        errors.push(issue('style-direction-required-field', `${path}/${field}`, `style direction ${field} is required.`));
      }
    }
    const id = isNonEmptyString(direction.id) ? direction.id.trim() : null;
    if (id && ids.has(id)) {
      errors.push(issue('duplicate-style-direction-id', `${path}/id`, `Style direction id duplicates /designIntent/styleDirections/${ids.get(id)}/id.`));
    } else if (id) {
      ids.set(id, index);
    }
    if (!isRecord(direction.profile)) {
      errors.push(issue('style-profile-required', `${path}/profile`, 'Each style direction requires a profile.'));
    } else {
      for (const section of styleProfileSections) {
        if (!isRecord(direction.profile[section]) || Object.keys(direction.profile[section]).length === 0) {
          errors.push(issue('style-profile-required', `${path}/profile/${section}`, `Style profiles require a non-empty ${section} section.`));
        }
      }
    }
    if (direction.id === designIntent.selectedStyleDirection) selected = { direction, index };
  });

  if (!isNonEmptyString(designIntent.selectedStyleDirection)) {
    errors.push(issue('style-direction-selection-required', '/designIntent/selectedStyleDirection', 'selectedStyleDirection is required when styleDirections are provided.'));
  } else if (!selected) {
    errors.push(issue('style-direction-not-found', '/designIntent/selectedStyleDirection', `Selected style direction ${designIntent.selectedStyleDirection} was not found.`));
  } else if (!isRecord(selected.direction.profile)) {
    errors.push(issue('style-profile-required', `/designIntent/styleDirections/${selected.index}/profile`, 'The selected style direction requires a complete profile.'));
  }

  const language = designIntent.visualLanguage;
  if (language !== undefined) {
    if (!isRecord(language)) {
      errors.push(issue('invalid-visual-language', '/designIntent/visualLanguage', 'visualLanguage must be an object.'));
    } else {
      if (!isNonEmptyString(language.sourceDirectionId)) {
        errors.push(issue('visual-language-source-required', '/designIntent/visualLanguage/sourceDirectionId', 'visualLanguage.sourceDirectionId is required.'));
      } else if (language.sourceDirectionId !== designIntent.selectedStyleDirection) {
        errors.push(issue('visual-language-source-mismatch', '/designIntent/visualLanguage/sourceDirectionId', 'visualLanguage.sourceDirectionId must match selectedStyleDirection.'));
      }
      for (const section of styleProfileSections) {
        if (!isRecord(language[section])) {
          errors.push(issue(
            'visual-language-profile-required',
            `/designIntent/visualLanguage/${section}`,
            `visualLanguage requires a non-empty ${section} section.`,
          ));
        }
      }
    }
  }
}

export function validateQualityMetadata(designIntent, errors, warnings) {
  const evidence = designIntent.evidence;
  if (evidence !== undefined) {
    if (!Array.isArray(evidence)) {
      errors.push(issue('invalid-evidence', '/designIntent/evidence', 'designIntent.evidence must be an array.'));
    } else {
      const ids = new Set();
      evidence.forEach((record, index) => {
        const path = `/designIntent/evidence/${index}`;
        if (!isRecord(record)) {
          errors.push(issue('invalid-evidence-record', path, 'Each evidence record must be an object.'));
          return;
        }
        for (const field of ['id', 'type', 'source', 'claim', 'capturedAt']) {
          if (!isNonEmptyString(record[field])) {
            errors.push(issue('evidence-field-required', `${path}/${field}`, `evidence.${field} is required.`));
          }
        }
        if (isNonEmptyString(record.id)) {
          if (ids.has(record.id.trim())) errors.push(issue('duplicate-evidence-id', `${path}/id`, 'Evidence ids must be unique.'));
          ids.add(record.id.trim());
        }
        if (!['high', 'medium', 'low'].includes(record.confidence)) {
          errors.push(issue('invalid-evidence-confidence', `${path}/confidence`, 'evidence.confidence must be high, medium, or low.'));
        } else if (record.confidence === 'low') {
          warnings.push(issue('low-confidence-evidence', `${path}/confidence`, 'Low-confidence evidence should not override user, brand, or project evidence.'));
        }
        if (record.freshness !== undefined && !['current', 'needs-review', 'historical'].includes(record.freshness)) {
          errors.push(issue('invalid-evidence-freshness', `${path}/freshness`, 'evidence.freshness is invalid.'));
        }
      });
    }
  }

  const tokens = designIntent.tokens;
  if (tokens !== undefined) {
    if (!isRecord(tokens)) errors.push(issue('invalid-tokens', '/designIntent/tokens', 'designIntent.tokens must be an object.'));
    if (isRecord(tokens) && Array.isArray(tokens.radiusTiers) && tokens.radiusTiers.length > 3) {
      warnings.push(issue('too-many-radius-tiers', '/designIntent/tokens/radiusTiers', 'Prefer no more than three primary radius tiers unless the reason is documented.'));
    }
  }

  const responsive = designIntent.responsiveContract;
  if (responsive !== undefined) {
    if (!isRecord(responsive)) errors.push(issue('invalid-responsive-contract', '/designIntent/responsiveContract', 'responsiveContract must be an object.'));
    else {
      for (const field of ['desktop', 'tablet', 'mobile', 'zoomAndReflow']) {
        if (!isNonEmptyString(responsive[field])) warnings.push(issue('responsive-contract-incomplete', `/designIntent/responsiveContract/${field}`, `responsiveContract should define ${field}.`));
      }
      if (!isNonEmptyStringArray(responsive.transformations)) warnings.push(issue('responsive-transformations-missing', '/designIntent/responsiveContract/transformations', 'responsiveContract should list concrete layout transformations.'));
    }
  }

  const budget = designIntent.performanceBudget;
  if (budget !== undefined) {
    if (!isRecord(budget)) errors.push(issue('invalid-performance-budget', '/designIntent/performanceBudget', 'performanceBudget must be an object.'));
    else {
      for (const field of ['motionPolicy', 'fontPolicy']) {
        if (!isNonEmptyString(budget[field])) warnings.push(issue('performance-budget-incomplete', `/designIntent/performanceBudget/${field}`, `performanceBudget should define ${field}.`));
      }
    }
  }

  const qa = designIntent.visualQaTargets;
  if (qa !== undefined) {
    if (!isRecord(qa)) errors.push(issue('invalid-visual-qa-targets', '/designIntent/visualQaTargets', 'visualQaTargets must be an object.'));
    else {
      if (!isNonEmptyStringArray(qa.viewports)) warnings.push(issue('visual-qa-viewports-missing', '/designIntent/visualQaTargets/viewports', 'visualQaTargets should include desktop and mobile viewport targets.'));
      if (qa.reducedMotion !== true) warnings.push(issue('visual-qa-reduced-motion-missing', '/designIntent/visualQaTargets/reducedMotion', 'visualQaTargets should explicitly cover reduced motion.'));
    }
  }
}

function isGenericOnlyGoal(goal) {
  const tokens = goal
    .trim()
    .toLowerCase()
    .split(/[\s,，、/|+&和与]+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0 || tokens.length > 3) return false;
  return tokens.every((token) => genericEmotionalTerms.has(token));
}

export function validateEmotionalIntent(designIntent, errors, warnings) {
  const intent = designIntent.emotionalIntent;
  if (intent === undefined) return;

  if (!isRecord(intent)) {
    errors.push(issue(
      'emotional-intent-invalid',
      '/designIntent/emotionalIntent',
      'designIntent.emotionalIntent must be an object.',
    ));
    return;
  }

  if (intent.source !== undefined && !emotionalSources.has(intent.source)) {
    errors.push(issue(
      'invalid-emotional-source',
      '/designIntent/emotionalIntent/source',
      `emotionalIntent.source must be one of: ${[...emotionalSources].join(', ')}.`,
    ));
  }

  if (intent.source === 'user-provided' && !isNonEmptyString(intent.userPhrase)) {
    warnings.push(issue(
      'emotional-user-phrase-missing',
      '/designIntent/emotionalIntent/userPhrase',
      'A user-stated feeling should keep the user\'s own words in emotionalIntent.userPhrase.',
    ));
  }

  if (isNonEmptyString(intent.userPhrase) && intent.source !== 'user-provided') {
    warnings.push(issue(
      'emotional-user-phrase-unmarked',
      '/designIntent/emotionalIntent/source',
      'emotionalIntent.userPhrase records the user\'s own words; set source to "user-provided" so the feeling stays binding.',
    ));
  }

  if (!isNonEmptyString(intent.goal)) {
    errors.push(issue(
      'emotional-goal-required',
      '/designIntent/emotionalIntent/goal',
      'emotionalIntent.goal must describe the feeling the page should produce.',
    ));
  } else if (isGenericOnlyGoal(intent.goal)) {
    warnings.push(issue(
      'generic-emotional-goal',
      '/designIntent/emotionalIntent/goal',
      'emotionalIntent.goal is only a generic descriptor; describe the user experience it produces.',
    ));
  }

  if (!isNonEmptyString(intent.rationale)) {
    errors.push(issue(
      'emotional-rationale-required',
      '/designIntent/emotionalIntent/rationale',
      'emotionalIntent.rationale must tie the goal to product, audience, or core task.',
    ));
  }

  const carriers = intent.carriers;
  if (!isRecord(carriers)) {
    errors.push(issue(
      'emotional-carriers-required',
      '/designIntent/emotionalIntent/carriers',
      'emotionalIntent.carriers must name at least one design layer that produces the feeling.',
    ));
  } else {
    const validLayers = Object.entries(carriers).filter(([layer, value]) => (
      emotionalCarrierLayers.has(layer) && isNonEmptyString(value)
    ));
    if (validLayers.length === 0) {
      errors.push(issue(
        'emotional-carriers-required',
        '/designIntent/emotionalIntent/carriers',
        `emotionalIntent.carriers must include at least one of: ${[...emotionalCarrierLayers].join(', ')}.`,
      ));
    }
    for (const layer of Object.keys(carriers)) {
      if (!emotionalCarrierLayers.has(layer)) {
        warnings.push(issue(
          'unknown-emotional-carrier',
          `/designIntent/emotionalIntent/carriers/${layer}`,
          `Unknown carrier layer ${layer}. Use ${[...emotionalCarrierLayers].join(', ')}.`,
        ));
      }
    }
  }

  if (!isNonEmptyStringArray(intent.avoid)) {
    errors.push(issue(
      'emotional-avoid-required',
      '/designIntent/emotionalIntent/avoid',
      'emotionalIntent.avoid must list treatments that would break the intended feeling.',
    ));
  }

  if (!isNonEmptyStringArray(intent.qaQuestions)) {
    errors.push(issue(
      'emotional-qa-required',
      '/designIntent/emotionalIntent/qaQuestions',
      'emotionalIntent.qaQuestions must list observable questions for rendered review.',
    ));
  }

  if (isNonEmptyString(designIntent.selectedStyleDirection) && Array.isArray(designIntent.styleDirections)) {
    const index = designIntent.styleDirections.findIndex((direction) => (
      isRecord(direction) && direction.id === designIntent.selectedStyleDirection
    ));
    if (index >= 0 && !isNonEmptyString(designIntent.styleDirections[index].emotionalEffect)) {
      errors.push(issue(
        'emotional-effect-required',
        `/designIntent/styleDirections/${index}/emotionalEffect`,
        'The selected style direction must state how it supports the emotional goal.',
      ));
    }
  }
}

const interactionStates = new Set(['hover', 'focus', 'pressed', 'active', 'selected', 'disabled']);
const statefulCapabilities = new Set(['data', 'async', 'interactive', 'forms', 'controls', 'overlay']);
const pageActionCapabilities = new Set(['marketing', 'interactive', 'forms', 'controls', 'overlay']);
const responsiveTransformationKeywords = [
  'stack', 'column', 'grid', 'reflow', 'collapse', 'drawer', 'sheet', 'scroll', 'wrap',
  'priority', 'overflow', 'truncate', 'disclosure', 'accordion', 'carousel', 'swipe',
  'sticky', 'pinned', 'dialog', 'hidden', 'split', 'inline', 'becomes',
  '单列', '堆叠', '折叠', '抽屉', '滚动', '换行', '隐藏', '优先级', '网格', '弹层', '横滑',
];

// A responsive note that names no transformation ("fits on mobile") is not a decision.
function looksVagueResponsive(value) {
  if (!isNonEmptyString(value)) return false;
  const text = value.toLowerCase();
  if (!responsiveTransformationKeywords.some((keyword) => text.includes(keyword))) return true;
  if (/[\u3400-\u4dbf\u4e00-\u9fff]/.test(value)) return false;
  return text.split(/\s+/).filter(Boolean).length < 3;
}

// Craft checks answer one question: would a senior designer accept this page as finished?
// They stay warnings so a plan remains valid, while --strict still blocks them.
export function validateCraft(document, errors, warnings) {
  const designIntent = isRecord(document.designIntent) ? document.designIntent : null;
  if (!designIntent) return;

  const principles = Array.isArray(designIntent.principles) ? designIntent.principles : [];
  if (principles.length > 0 && principles.length < 3) {
    warnings.push(issue('principles-too-few', '/designIntent/principles', 'Prefer 3–5 testable principles; one line rarely constrains a page.'));
  } else if (principles.length > 5) {
    warnings.push(issue('principles-too-many', '/designIntent/principles', 'More than five principles stops being a hierarchy; keep 3–5.'));
  }

  if (designIntent.primaryAction !== undefined && !isNonEmptyString(designIntent.primaryAction)) {
    errors.push(issue('invalid-primary-action', '/designIntent/primaryAction', 'designIntent.primaryAction must be a non-empty string when present.'));
  }

  if (designIntent.successCriteria === undefined) {
    warnings.push(issue('success-criteria-missing', '/designIntent/successCriteria', 'Name the observable outcomes this page must produce; rendered QA answers them one by one.'));
  } else if (!isNonEmptyStringArray(designIntent.successCriteria)) {
    errors.push(issue('invalid-success-criteria', '/designIntent/successCriteria', 'designIntent.successCriteria must be a non-empty array of non-empty strings.'));
  }

  if (isNonEmptyString(designIntent.visualDirection) && isGenericOnlyGoal(designIntent.visualDirection)) {
    warnings.push(issue('generic-visual-direction', '/designIntent/visualDirection', 'visualDirection only names generic adjectives; state the shape, material, and interaction boundaries that carry it.'));
  }

  if (designIntent.tokens === undefined) {
    warnings.push(issue('tokens-missing', '/designIntent/tokens', 'Record type scale, spacing rhythm, radius tiers, and elevation tiers so the page keeps one rhythm.'));
  } else if (isRecord(designIntent.tokens) && !isNonEmptyString(designIntent.tokens.spacingRhythm)) {
    warnings.push(issue('spacing-rhythm-missing', '/designIntent/tokens/spacingRhythm', 'Define the spacing rhythm (base unit and steps) the page reuses.'));
  }

  const directions = Array.isArray(designIntent.styleDirections) ? designIntent.styleDirections : [];
  const selected = directions.find((direction) => isRecord(direction) && direction.id === designIntent.selectedStyleDirection);
  if (isRecord(selected) && isRecord(selected.profile) && !isNonEmptyStringArray(selected.profile.effectBoundaries)) {
    warnings.push(issue('effect-boundaries-missing', `/designIntent/styleDirections/${directions.indexOf(selected)}/profile/effectBoundaries`, 'The selected direction should state which effects are out of bounds, not only what it uses.'));
  }

  const regions = Array.isArray(document.regions) ? document.regions : [];
  let focalCount = 0;
  const pageCapabilities = new Set();

  regions.forEach((region, index) => {
    if (!isRecord(region)) return;
    const regionPath = `/regions/${index}`;
    const capabilities = isNonEmptyStringArray(region.capabilities) ? region.capabilities : [];
    const states = isNonEmptyStringArray(region.states) ? region.states.map((state) => state.toLowerCase()) : [];
    capabilities.forEach((capability) => pageCapabilities.add(capability));

    if (region.emotionalRole === 'focal') focalCount += 1;

    if (looksVagueResponsive(region.responsive)) {
      warnings.push(issue('vague-responsive', `${regionPath}/responsive`, 'Describe the transformation — what becomes what at which width — instead of "make it responsive".'));
    }

    if (capabilities.some((capability) => statefulCapabilities.has(capability))
      && states.length === 1 && states[0] === 'default') {
      warnings.push(issue('single-default-state', `${regionPath}/states`, 'An operable or data-backed region needs more than a default state.'));
    }

    if (capabilities.includes('interactive')
      && !states.some((state) => interactionStates.has(state))) {
      warnings.push(issue('interactive-states-incomplete', `${regionPath}/states`, 'Interactive regions should name the interaction states they render: hover, focus, pressed, disabled.'));
    }

    if ((capabilities.includes('data') || capabilities.includes('async')) && !isRecord(region.contentModel)) {
      warnings.push(issue('content-model-missing', `${regionPath}/contentModel`, 'Data-backed regions need a content model so realistic content drives the layout.'));
    }
  });

  if (focalCount > 1) {
    errors.push(issue('multiple-focal-regions', '/regions', `Only one region can be emotionalRole "focal"; found ${focalCount}. A page of focal regions has no focus.`));
  }

  const expectsAction = designIntent.purpose === 'act' || (
    !isReadingPurpose(designIntent.purpose) && [...pageCapabilities].some(capability => pageActionCapabilities.has(capability))
  );
  if (expectsAction && !isNonEmptyString(designIntent.primaryAction)) {
    warnings.push(issue('primary-action-missing', '/designIntent/primaryAction', 'An operable or marketing page should name its single primary action.'));
  }
}
