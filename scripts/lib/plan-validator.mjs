import { planPolicyErrors } from './plan-policy.mjs';
import { isRecord, isNonEmptyString, isNonEmptyStringArray, issue } from './plan-fields.mjs';
import { visualIntentErrors } from './visual-intent.mjs';
import { validateContrastPairs } from './plan-contrast.mjs';
import { validateCraft, validateStyleDirections, validateQualityMetadata, validateEmotionalIntent } from './plan-design.mjs';

const requiredDesignIntentFields = ['product', 'audience', 'coreTask', 'visualDirection', 'density'];
const validDensities = new Set(['compact', 'comfortable', 'spacious']);
const canonicalCapabilities = new Set([
  'navigation', 'forms', 'controls', 'data', 'table', 'chart', 'metrics',
  'overlay', 'feedback', 'layout', 'marketing', 'interactive', 'async', 'scene3d',
]);
const asyncStates = ['loading', 'empty', 'error', 'success'];
const interactiveImplyingCapabilities = new Set(['forms', 'controls', 'overlay']);
const dataImplyingCapabilities = new Set(['table', 'chart', 'metrics']);
const knownFoundations = new Set(['shadcn', 'heroui', 'mantine', 'mui', 'ant-design', 'chakra-ui']);
const knownEnhancers = new Set(['magicui', 'aceternity']);
const capabilityLibraries = new Set([
  'three',
  '@react-three/fiber',
  '@babylonjs/core',
  'recharts',
  'tanstack-table',
  '@tanstack/react-table',
  '@tanstack/table-core',
  'lucide',
  'lucide-react',
  'motion',
  'framer-motion',
  'sonner',
]);
const identifierAliases = new Map([
  ['antd', 'ant-design'],
  ['material-ui', 'mui'],
  ['nextui', 'heroui'],
  ['magic-ui', 'magicui'],
  ['chakra', 'chakra-ui'],
]);
const emotionalRoles = new Set(['focal', 'supporting', 'neutral', 'transition']);

function normalizeIdentifier(value) {
  if (!isNonEmptyString(value)) return null;
  const normalized = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return identifierAliases.get(normalized) ?? normalized;
}

function normalizedComponentName(value) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function normalizedSystem(value) {
  if (isNonEmptyString(value)) return normalizeIdentifier(value);
  if (Array.isArray(value) && value.length === 1 && isNonEmptyString(value[0])) {
    return normalizeIdentifier(value[0]);
  }
  return null;
}

function validateSystem(value, field, errors, { allowNull = false } = {}) {
  if (allowNull && value === null) return;
  if (isNonEmptyString(value)) return;

  errors.push(issue(
    `invalid-${field}`,
    `/${field}`,
    `${field} must be ${allowNull ? 'null or ' : ''}a non-empty string.`,
  ));
}

function validateSelectionSource(source, path, foundation, enhancer, errors) {
  const normalizedSource = normalizeIdentifier(source);
  if (!normalizedSource) return;

  if (knownFoundations.has(normalizedSource) && foundation && normalizedSource !== foundation) {
    errors.push(issue(
      'foundation-source-conflict',
      `${path}/selection/source`,
      `Selection source ${source} conflicts with declared foundation ${foundation}.`,
    ));
  }

  const selectsEnhancerAlias = normalizedSource === 'enhancer';
  const selectsKnownEnhancer = knownEnhancers.has(normalizedSource);
  if ((selectsEnhancerAlias && !enhancer) || (selectsKnownEnhancer && normalizedSource !== enhancer)) {
    errors.push(issue(
      'enhancer-source-conflict',
      `${path}/selection/source`,
      `Selection source ${source} is not the declared enhancer${enhancer ? ` ${enhancer}` : ''}.`,
    ));
  }
}

const knownEnhancerRegistries = new Map([
  ['magicui', '@magicui'],
  ['aceternity', '@aceternity'],
]);

function validateProjectConsistency(document, project, foundation, enhancer, errors, warnings) {
  const detected = [...new Set(
    (Array.isArray(project.designSystems) ? project.designSystems : [])
      .map((value) => normalizeIdentifier(value))
      .filter(Boolean),
  )];

  if (foundation) {
    if (detected.length === 0) {
      warnings.push(issue(
        'foundation-unverified',
        '/foundation',
        `Foundation ${document.foundation} could not be verified from the inspected project; confirm it before relying on project primitives.`,
      ));
    } else if (!detected.includes(foundation)) {
      errors.push(issue(
        'foundation-not-in-project',
        '/foundation',
        `Foundation ${document.foundation} is not detected in the project (detected: ${detected.join(', ')}). Keep the existing foundation, or record an authorized migration before implementing.`,
      ));
    }
  }

  if (enhancer && knownEnhancerRegistries.has(enhancer)) {
    const namespace = knownEnhancerRegistries.get(enhancer);
    const registries = Array.isArray(project?.shadcn?.registries) ? project.shadcn.registries : [];
    if (!registries.includes(namespace)) {
      warnings.push(issue(
        'enhancer-registry-not-configured',
        '/enhancer',
        `The ${namespace} registry is not configured in components.json; ${document.enhancer} components stay unverified until it is.`,
      ));
    }
  }

  const dependencies = Array.isArray(document.dependencies) ? document.dependencies : [];
  if (dependencies.length === 0) return;

  if (project.hasPackageJson !== true) {
    warnings.push(issue(
      'dependency-unverified',
      '/dependencies',
      'Dependencies could not be checked because the project has no readable package.json.',
    ));
    return;
  }

  const installed = new Set(Array.isArray(project.dependencies) ? project.dependencies : []);
  dependencies.forEach((dependency, index) => {
    if (!isRecord(dependency) || !isNonEmptyString(dependency.name) || typeof dependency.new !== 'boolean') return;
    const name = dependency.name.trim();
    if (dependency.new === false && !installed.has(name)) {
      errors.push(issue(
        'dependency-not-installed',
        `/dependencies/${index}/name`,
        `Dependency ${name} is marked as installed but does not appear in the project's package.json.`,
      ));
    }
    if (dependency.new === true && installed.has(name)) {
      warnings.push(issue(
        'dependency-marked-new-but-installed',
        `/dependencies/${index}/new`,
        `Dependency ${name} is already installed; mark new: false so the dependency budget stays accurate.`,
      ));
    }
  });
}

export function validateComponentPlan(plan, { project } = {}) {
  const errors = [];
  const warnings = [];
  const document = isRecord(plan) ? plan : {};

  if (document.version !== 1) {
    errors.push(issue('invalid-version', '/version', 'version must equal 1.'));
  }

  errors.push(...planPolicyErrors(document));
  validateCraft(document, errors, warnings);

  if (!isRecord(document.designIntent)) {
    errors.push(issue('invalid-design-intent', '/designIntent', 'designIntent must be an object.'));
  } else {
    for (const field of requiredDesignIntentFields) {
      if (!isNonEmptyString(document.designIntent[field])) {
        errors.push(issue('design-intent-field-required', `/designIntent/${field}`, `designIntent.${field} is required.`));
      }
    }
    if (isNonEmptyString(document.designIntent.density) && !validDensities.has(document.designIntent.density)) {
      errors.push(issue(
        'invalid-density',
        '/designIntent/density',
        `designIntent.density must be one of: ${[...validDensities].join(', ')}.`,
      ));
    }
    errors.push(...visualIntentErrors(document.designIntent));
    validateStyleDirections(document.designIntent, errors, warnings);
    validateQualityMetadata(document.designIntent, errors, warnings);
    validateEmotionalIntent(document.designIntent, errors, warnings);
    validateContrastPairs(document.designIntent, project, errors, warnings);
    if (!isNonEmptyStringArray(document.designIntent.principles)) {
      errors.push(issue(
        'design-intent-field-required',
        '/designIntent/principles',
        'designIntent.principles must be a non-empty array of non-empty strings.',
      ));
    }
  }

  validateSystem(document.foundation, 'foundation', errors);
  validateSystem(document.enhancer, 'enhancer', errors, { allowNull: true });
  const foundation = normalizedSystem(document.foundation);
  const enhancer = normalizedSystem(document.enhancer);
  if (enhancer && capabilityLibraries.has(enhancer)) {
    errors.push(issue(
      'capability-library-as-enhancer',
      '/enhancer',
      `${document.enhancer} is a capability library; list it in dependencies, not enhancer.`,
    ));
  }

  if (!Array.isArray(document.dependencies)) {
    errors.push(issue('invalid-dependencies', '/dependencies', 'dependencies must be an array.'));
  } else {
    document.dependencies.forEach((dependency, index) => {
      const dependencyPath = `/dependencies/${index}`;
      if (!isRecord(dependency)) {
        errors.push(issue('invalid-dependency', dependencyPath, 'Each dependency must be an object.'));
        return;
      }
      for (const field of ['name', 'reason']) {
        if (!isNonEmptyString(dependency[field])) {
          errors.push(issue('dependency-field-required', `${dependencyPath}/${field}`, `dependency.${field} is required.`));
        }
      }
      if (typeof dependency.new !== 'boolean') {
        errors.push(issue('dependency-new-required', `${dependencyPath}/new`, 'dependency.new must be a boolean.'));
      }
    });
  }

  if (project) validateProjectConsistency(document, project, foundation, enhancer, errors, warnings);

  if (!Array.isArray(document.regions)) {
    errors.push(issue('invalid-regions', '/regions', 'regions must be an array.'));
  } else {
    const regionIds = new Map();
    document.regions.forEach((region, index) => {
      const regionPath = `/regions/${index}`;
      if (!isRecord(region)) {
        errors.push(issue('invalid-region', regionPath, 'Each region must be an object.'));
        return;
      }

      for (const field of ['id', 'need', 'reason', 'responsive']) {
        if (!isNonEmptyString(region[field])) {
          errors.push(issue('region-field-required', `${regionPath}/${field}`, `region.${field} is required.`));
        }
      }
      if (isNonEmptyString(region.id)) {
        const normalizedId = region.id.trim();
        if (regionIds.has(normalizedId)) {
          errors.push(issue(
            'duplicate-region-id',
            `${regionPath}/id`,
            `region.id duplicates /regions/${regionIds.get(normalizedId)}/id.`,
          ));
        } else {
          regionIds.set(normalizedId, index);
        }
      }

      const capabilitiesValid = isNonEmptyStringArray(region.capabilities);
      const statesValid = isNonEmptyStringArray(region.states);
      const duplicateCapabilities = capabilitiesValid
        ? region.capabilities.filter((capability, index) => region.capabilities.indexOf(capability) !== index)
        : [];
      const unknownCapabilities = capabilitiesValid
        ? region.capabilities.filter((capability) => !canonicalCapabilities.has(capability))
        : [];
      const selectionValid = isRecord(region.selection);
      const accessibilityValid = isRecord(region.accessibility);

      if (!capabilitiesValid) {
        errors.push(issue(
          'invalid-region-capabilities',
          `${regionPath}/capabilities`,
          'region.capabilities must be a non-empty array of non-empty strings.',
        ));
      }
      if (!statesValid) {
        errors.push(issue(
          'invalid-region-states',
          `${regionPath}/states`,
          'region.states must be a non-empty array of non-empty strings.',
        ));
      }
      if (!selectionValid) {
        errors.push(issue('invalid-region-selection', `${regionPath}/selection`, 'region.selection must be an object.'));
      }
      if (!accessibilityValid) {
        errors.push(issue('invalid-region-accessibility', `${regionPath}/accessibility`, 'region.accessibility must be an object.'));
      }
      if (duplicateCapabilities.length > 0) {
        warnings.push(issue(
          'duplicate-capability',
          `${regionPath}/capabilities`,
          `Region capabilities contain duplicate token(s): ${[...new Set(duplicateCapabilities)].join(', ')}.`,
        ));
      }
      if (unknownCapabilities.length > 0) {
        warnings.push(issue(
          'unknown-capability',
          `${regionPath}/capabilities`,
          `Unknown capability token(s): ${[...new Set(unknownCapabilities)].join(', ')}. Use canonical lowercase tokens.`,
        ));
      }

      const selection = selectionValid ? region.selection : {};
      const accessibility = accessibilityValid ? region.accessibility : {};
      const capabilities = capabilitiesValid ? region.capabilities : [];
      const states = statesValid ? region.states : [];

      if (!isNonEmptyString(selection.source)) {
        errors.push(issue('selection-source-required', `${regionPath}/selection/source`, 'selection.source must be a non-empty string.'));
      } else {
        validateSelectionSource(selection.source, regionPath, foundation, enhancer, errors);
      }
      if (!isNonEmptyString(selection.component)) {
        errors.push(issue('selection-component-required', `${regionPath}/selection/component`, 'selection.component must be a non-empty string.'));
      } else if (normalizeIdentifier(selection.source) === 'project' && project) {
        const projectComponents = Array.isArray(project.components) ? project.components : [];
        const componentNames = new Set(projectComponents.map((component) => (
          normalizedComponentName(component?.name ?? component)
        )));
        if (!componentNames.has(normalizedComponentName(selection.component))) {
          errors.push(issue(
            'project-component-not-found',
            `${regionPath}/selection/component`,
            `Project component ${selection.component} was not found in the inspected project.`,
          ));
        }
      }

      if (normalizeIdentifier(selection.source) === 'custom') {
        if (!isNonEmptyString(region.customReason)) {
          errors.push(issue('custom-reason-required', `${regionPath}/customReason`, 'Custom selections require customReason.'));
        }
        if (!isNonEmptyStringArray(region.rejectedCandidates)) {
          errors.push(issue(
            'rejected-candidates-required',
            `${regionPath}/rejectedCandidates`,
            'Custom selections require a non-empty rejectedCandidates string array.',
          ));
        }
      }

      const interactiveImplications = capabilities.filter((capability) => (
        interactiveImplyingCapabilities.has(capability)
      ));
      if (interactiveImplications.length > 0 && !capabilities.includes('interactive')) {
        errors.push(issue(
          'interactive-capability-required',
          `${regionPath}/capabilities`,
          `${interactiveImplications.join(', ')} capabilities require the interactive capability.`,
        ));
      }

      const dataImplications = capabilities.filter((capability) => dataImplyingCapabilities.has(capability));
      if (dataImplications.length > 0 && !capabilities.includes('data')) {
        errors.push(issue(
          'data-capability-required',
          `${regionPath}/capabilities`,
          `${dataImplications.join(', ')} capabilities require the data capability.`,
        ));
      }

      if (capabilities.includes('interactive')) {
        for (const field of ['keyboard', 'focus', 'semantics']) {
          if (!isNonEmptyString(accessibility[field])) {
            errors.push(issue(
              'interactive-accessibility-required',
              `${regionPath}/accessibility/${field}`,
              `Interactive regions require accessibility.${field}.`,
            ));
          }
        }
      }

      if (isRecord(region.dataViz)) {
        for (const field of ['question', 'textAlternative']) {
          if (!isNonEmptyString(region.dataViz[field])) {
            errors.push(issue('data-viz-field-required', `${regionPath}/dataViz/${field}`, `dataViz.${field} is required for chart regions.`));
          }
        }
      }
      if (capabilities.includes('chart') && !isRecord(region.dataViz)) {
        errors.push(issue('data-viz-required', `${regionPath}/dataViz`, 'Chart regions require dataViz metadata with a question and text alternative.'));
      }
      if (isRecord(region.performance) && typeof region.performance.clientOnly !== 'boolean' && region.performance.clientOnly !== undefined) {
        errors.push(issue('invalid-region-performance', `${regionPath}/performance/clientOnly`, 'performance.clientOnly must be a boolean.'));
      }

      if (region.emotionalRole !== undefined && !emotionalRoles.has(region.emotionalRole)) {
        errors.push(issue(
          'invalid-emotional-role',
          `${regionPath}/emotionalRole`,
          `region.emotionalRole must be one of: ${[...emotionalRoles].join(', ')}.`,
        ));
      }
      if (region.emotionalContribution !== undefined && !isNonEmptyString(region.emotionalContribution)) {
        errors.push(issue(
          'invalid-emotional-contribution',
          `${regionPath}/emotionalContribution`,
          'region.emotionalContribution must be a non-empty string when present.',
        ));
      }

      if (statesValid && (capabilities.includes('data') || capabilities.includes('async'))) {
        const missing = asyncStates.filter((state) => !states.includes(state));
        if (missing.length) {
          warnings.push(issue(
            'async-states-incomplete',
            `${regionPath}/states`,
            `Data or async regions should include loading, empty, error, and success states; missing: ${missing.join(', ')}.`,
          ));
        }
      }
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary: {
      regionCount: Array.isArray(document.regions) ? document.regions.length : 0,
      errorCount: errors.length,
      warningCount: warnings.length,
    },
  };
}
