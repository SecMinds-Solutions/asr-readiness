// Verdicts (CONTEXT.md): the outcome of an Analysis for each ASR rule. Pure: no network, storage or React.
import { ASR_RULES, type AsrRule } from './asrRules';
import { intuneExclusionProblem } from './intuneExclusion';
import type { AuditEventGroup, AuditEvents, RuleAuditEvents } from './auditEvents';
import { auditPeriodsFailed, type AuditPeriod, type AuditPeriodsResult } from './auditPeriods';
import type { RuleModes, RuleState } from './intuneRuleModes';
import type { Coverage } from './ruleOverview';
import { MAX_SUGGESTED_EXCLUSIONS, MINIMUM_AUDIT_PERIOD_DAYS, OBSERVATION_WINDOW_DAYS } from './thresholds';
import { userWritableLocation } from './userWritable';

export type Verdict = 'Ready to block' | 'Ready with exclusions' | 'Not ready' | 'No evidence';

/** The devices a Verdict speaks for: those reporting the rule in Audit mode, out of all reporting devices. */
export interface VerdictCoverage {
  auditDevices: number;
  devices: number;
}

export type RuleAssessment =
  /** Not a Verdict (CONTEXT.md: Already blocking); Coverage counts Audit mode, so it has none. */
  | { kind: 'already-blocking'; rule: AsrRule; reason: string; coverage: null }
  | {
      kind: 'verdict';
      rule: AsrRule;
      verdict: Verdict;
      /** Why the rule got this Verdict, in words for the User. */
      reason: string;
      /** For Ready with exclusions: the paths all Audit events come from. Empty otherwise. */
      paths: string[];
      coverage: VerdictCoverage | null;
    };

export interface VerdictInput {
  modes: RuleModes;
  coverage: Coverage | null;
  /** Failed when the Intune audit log could not be read: rules in Audit mode then get No evidence, the rest their Verdict. */
  auditPeriods: AuditPeriodsResult;
  auditEvents: AuditEvents;
}

type Judgement = { verdict: Verdict; reason: string; paths?: string[] };

const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;
/** How long Intune has left the rule alone, in words for the User. */
const unchangedFor = (period: AuditPeriod) =>
  `Intune has not changed the policies that set this rule, or their assignments, for ${period.atLeast ? 'at least ' : ''}${days(period.days)}`;
const paths = (count: number) => `${count} ${count === 1 ? 'path' : 'paths'}`;

/** Whether Intune puts the rule in Audit mode: if so, a note when only some groups are; if not, why not. */
type IntuneAuditMode = { inAudit: true; note: string } | { inAudit: false; reason: string };

function intuneAuditMode(state: RuleState): IntuneAuditMode {
  switch (state.kind) {
    case 'mode':
      if (state.mode === 'Audit') return { inAudit: true, note: '' };
      return {
        inAudit: false,
        reason:
          state.mode === 'Not configured'
            ? 'Not in Audit mode: no Intune policy configures this rule.'
            : `Not in Audit mode: Intune sets it to ${state.mode}.`,
      };
    case 'conflict':
      return {
        inAudit: false,
        reason: 'Intune policies conflict on this rule: on a device that gets both, Intune applies neither Rule mode.',
      };
    case 'differs-by-group': {
      const auditing = state.policies.filter((entry) => entry.mode === 'Audit').map((entry) => entry.policy);
      if (auditing.length === 0) return { inAudit: false, reason: 'Not in Audit mode: no Intune policy sets Audit mode for this rule.' };
      return { inAudit: true, note: ` Only the groups of ${auditing.join(', ')} are in Audit mode.` };
    }
  }
}

/** The file an exclusion would name for one group of Audit events (see AsrRule.excludes); empty when it has none. */
export function exclusionPath(rule: AsrRule, group: AuditEventGroup): string {
  if (rule.excludes === 'target') return group.path;
  const folder = group.applicationFolder.replace(/\\+$/, '');
  if (!folder || !group.application) return '';
  // Advanced hunting's InitiatingProcessFolderPath often already ends with the file name.
  return folder.toLowerCase().endsWith(`\\${group.application.toLowerCase()}`) ? folder : `${folder}\\${group.application}`;
}

/** Two paths name the same file when their keys are equal: compared without case or slash direction. */
export const pathKey = (path: string) => path.replace(/\//g, '\\').toLowerCase();

/** Distinct paths, compared without case or slash direction, in the order of the largest groups first. */
function distinctPaths(rule: AsrRule, events: RuleAuditEvents): string[] {
  const seen = new Map<string, string>();
  for (const group of events.groups) {
    const path = exclusionPath(rule, group);
    const key = pathKey(path);
    if (!seen.has(key)) seen.set(key, path);
  }
  return [...seen.values()];
}

/**
 * Why the application that triggered a group of Audit events makes excluding the file it acted on
 * unsafe, or null. Excluding the file would let an application from a User-writable location
 * through, and an application whose folder is unknown may be in one.
 */
export function unsafeApplication(group: AuditEventGroup): string | null {
  if (!group.applicationFolder) {
    return `Audit events are triggered by ${group.application || 'an application'} whose folder advanced hunting does not record, so it may run from a User-writable location.`;
  }
  const location = userWritableLocation(group.applicationFolder);
  if (location) {
    return `Audit events are triggered by an application in a User-writable location (${location}), where ordinary users can replace it: ${group.applicationFolder}`;
  }
  return null;
}

/** For a rule that excludes the file it acts on: the first application that makes excluding that file unsafe, or null. */
const firstUnsafeApplication = (events: RuleAuditEvents): string | null =>
  events.groups.map(unsafeApplication).find((reason) => reason !== null) ?? null;

function judgeEvents(rule: AsrRule, events: RuleAuditEvents, period: AuditPeriod): Judgement {
  const auditFor = unchangedFor(period);
  if (events.events === 0) {
    return { verdict: 'Ready to block', reason: `${auditFor}, and there are no Audit events in the last ${OBSERVATION_WINDOW_DAYS} days.` };
  }
  if (!events.complete) {
    return {
      verdict: 'Not ready',
      reason: 'Not every application and path of its Audit events was returned, so they cannot all be excluded.',
    };
  }
  const found = distinctPaths(rule, events);
  if (found.includes('')) return { verdict: 'Not ready', reason: 'Audit events have no path, so they cannot be excluded.' };
  for (const path of found) {
    const location = userWritableLocation(path);
    if (location) {
      return { verdict: 'Not ready', reason: `Audit events come from a User-writable location (${location}), which is never excluded: ${path}` };
    }
  }
  for (const path of found) {
    const problem = intuneExclusionProblem(path);
    if (problem) {
      return { verdict: 'Not ready', reason: `Audit events come from a path Intune does not take as an exclusion (${problem}): ${path}` };
    }
  }
  const application = rule.excludes === 'target' ? firstUnsafeApplication(events) : null;
  if (application) return { verdict: 'Not ready', reason: application };
  if (found.length > MAX_SUGGESTED_EXCLUSIONS) {
    return {
      verdict: 'Not ready',
      reason: `Audit events come from ${paths(found.length)}; at most ${MAX_SUGGESTED_EXCLUSIONS} can be excluded.`,
    };
  }
  return {
    verdict: 'Ready with exclusions',
    reason: `${auditFor}. All ${events.events} Audit events in the last ${OBSERVATION_WINDOW_DAYS} days come from ${paths(found.length)}, none User-writable and each one Intune takes as an exclusion.`,
    paths: found,
  };
}

function judge(rule: AsrRule, state: RuleState, coverage: VerdictCoverage | null, input: VerdictInput): Judgement {
  const mode = intuneAuditMode(state);
  if (!mode.inAudit) return { verdict: 'No evidence', reason: mode.reason };

  if (!coverage || coverage.auditDevices === 0) {
    return { verdict: 'No evidence', reason: `No device reports this rule in Audit mode.${mode.note}` };
  }
  if (auditPeriodsFailed(input.auditPeriods)) {
    return {
      verdict: 'No evidence',
      reason: `The Intune audit log could not be read, so the Audit period is not known: ${input.auditPeriods.failed}${mode.note}`,
    };
  }
  const period = input.auditPeriods[rule.guid];
  if (!period) {
    return { verdict: 'No evidence', reason: `The Audit period of this rule is not known.${mode.note}` };
  }
  if (period.days < MINIMUM_AUDIT_PERIOD_DAYS) {
    return {
      verdict: 'No evidence',
      reason: `Intune changed a policy that sets this rule, or its assignments, ${days(period.days)} ago; the Minimum audit period is ${MINIMUM_AUDIT_PERIOD_DAYS} days.${mode.note}`,
    };
  }
  const events = input.auditEvents.rules.find((entry) => entry.rule.guid === rule.guid);
  if (!events) {
    return { verdict: 'No evidence', reason: 'Advanced hunting records no Audit events for this rule, so its Audit mode says nothing.' };
  }
  const judgement = judgeEvents(rule, events, period);
  return { ...judgement, reason: `${judgement.reason}${mode.note}` };
}

/** Every catalogue rule with its Verdict, or Already blocking, and the Coverage it speaks for. */
export function verdictsFor(input: VerdictInput): RuleAssessment[] {
  return ASR_RULES.map((rule): RuleAssessment => {
    const state = input.modes.rules.find((entry) => entry.rule.guid === rule.guid)?.state ?? {
      kind: 'mode',
      mode: 'Not configured',
      policies: [],
    };
    const coverage = input.coverage
      ? { auditDevices: input.coverage.auditDevices[rule.guid] ?? 0, devices: input.coverage.devices }
      : null;
    if (state.kind === 'mode' && state.mode === 'Block') {
      return { kind: 'already-blocking', rule, reason: 'Intune already sets this rule to Block mode.', coverage: null };
    }
    const { verdict, reason, paths: found = [] } = judge(rule, state, coverage, input);
    return { kind: 'verdict', rule, verdict, reason, paths: found, coverage };
  });
}
