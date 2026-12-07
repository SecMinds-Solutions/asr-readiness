// Adjusting the Suggested policy (CONTEXT.md: Chosen exclusion, Adjusted policy; ADR-0011). The
// Analysis decides the advice; the User may deviate from it within limits: leave a ready rule out,
// untick a Suggested exclusion, add a Not ready rule, and choose paths from a rule's Audit events as
// exclusions, never one in a User-writable location or one Intune refuses. The Verdicts do not
// change. Pure: no network, storage or React.
import { ASR_RULES, type AsrRule } from './asrRules';
import type { AuditEventGroup, AuditEvents } from './auditEvents';
import { intuneExclusionProblem } from './intuneExclusion';
import { localDate } from '../localDate';
import { blockPolicy, policyFileName, type BlockedRule, type SettingsCatalogPolicy } from './suggestedPolicy';
import { MAX_SUGGESTED_EXCLUSIONS } from './thresholds';
import { userWritableLocation } from './userWritable';
import { exclusionPath, pathKey, unsafeApplication, type RuleAssessment, type VerdictCoverage } from './verdicts';

/** The Verdicts of the rules the User can adjust: the ready ones and the Not ready ones. */
export type AdjustableVerdict = 'Ready to block' | 'Ready with exclusions' | 'Not ready';

/** One group of a rule's Audit events, with the path an exclusion for it would name. */
export interface ExclusionRow {
  group: AuditEventGroup;
  /** The file an exclusion for this group names (see AsrRule.excludes); empty when advanced hunting has none. */
  path: string;
  /** Why the path cannot be a Chosen exclusion, in words for the User; null when it can. */
  refused: string | null;
  /** A caution for a path that can be chosen: the application that triggered the events may be replaced by ordinary users. */
  note: string | null;
}

/** A rule the User can put in or leave out of the policy, with its Audit events to choose exclusions from. */
export interface AdjustableRule {
  rule: AsrRule;
  verdict: AdjustableVerdict;
  reason: string;
  coverage: VerdictCoverage | null;
  /** The Analysis's Suggested exclusions; empty unless the Verdict is Ready with exclusions. */
  suggestedExclusions: readonly string[];
  /** Every group of Audit events that was read, largest first. */
  rows: ExclusionRow[];
  /** All Audit events of the rule in the Observation window. */
  events: number;
  /** False when the rows do not account for every Audit event (see RuleAuditEvents.complete). */
  complete: boolean;
}

/** Why a path can never be an exclusion, in words for the User, or null when it can. */
export function exclusionRefusal(path: string): string | null {
  if (path.trim() === '') return 'Advanced hunting records no path, so it cannot be excluded.';
  const location = userWritableLocation(path);
  if (location) return `In a User-writable location (${location}), which is never excluded.`;
  const problem = intuneExclusionProblem(path);
  return problem ? `Intune does not take it as an exclusion: ${problem}.` : null;
}

/** Every Ready to block, Ready with exclusions and Not ready rule, in catalogue order, with its Audit events as rows. */
export function adjustableRules(assessments: readonly RuleAssessment[], auditEvents: AuditEvents): AdjustableRule[] {
  const byGuid = new Map(assessments.map((assessment) => [assessment.rule.guid, assessment]));
  return ASR_RULES.flatMap((rule): AdjustableRule[] => {
    const assessment = byGuid.get(rule.guid);
    if (assessment?.kind !== 'verdict' || assessment.verdict === 'No evidence') return [];
    const events = auditEvents.rules.find((entry) => entry.rule.guid === rule.guid);
    const rows = (events?.groups ?? []).map((group): ExclusionRow => {
      const path = exclusionPath(rule, group);
      const refused = exclusionRefusal(path);
      const note = refused === null && rule.excludes === 'target' ? unsafeApplication(group) : null;
      return { group, path, refused, note };
    });
    return [
      {
        rule,
        verdict: assessment.verdict,
        reason: assessment.reason,
        coverage: assessment.coverage,
        suggestedExclusions: assessment.verdict === 'Ready with exclusions' ? assessment.paths : [],
        rows,
        events: events?.events ?? 0,
        complete: events?.complete ?? true,
      },
    ];
  });
}

/** What the User chose for one rule: whether it is in the policy, and its exclusions. */
export interface RuleChoice {
  inPolicy: boolean;
  exclusions: readonly string[];
}

/** The User's choices per rule GUID. They live in browser memory only (ADR-0003). */
export type Choices = Readonly<Record<string, RuleChoice>>;

/** Whether the Analysis puts the rule in the Suggested policy: it is ready. */
export const isSuggested = (rule: AdjustableRule) => rule.verdict !== 'Not ready';

/** The choices that give the Suggested policy: the ready rules with their Suggested exclusions, nothing else. */
export function suggestedChoices(rules: readonly AdjustableRule[]): Choices {
  return Object.fromEntries(
    rules.map((rule) => [rule.rule.guid, { inPolicy: isSuggested(rule), exclusions: [...rule.suggestedExclusions] }]),
  );
}

/** The User's choice for a rule; the suggested one when they made none. */
export const choiceOf = (choices: Choices, rule: AdjustableRule): RuleChoice =>
  choices[rule.rule.guid] ?? { inPolicy: isSuggested(rule), exclusions: rule.suggestedExclusions };

const hasPath = (paths: readonly string[], path: string) => paths.some((entry) => pathKey(entry) === pathKey(path));

/** Whether a path is one of the exclusions of this choice. */
export const isExcluded = (choice: RuleChoice, path: string) => hasPath(choice.exclusions, path);

/** The exclusions of this choice that are not Suggested exclusions of the rule: its Chosen exclusions. */
export const chosenExclusions = (rule: AdjustableRule, choice: RuleChoice) =>
  choice.exclusions.filter((path) => !hasPath(rule.suggestedExclusions, path));

/** The choices with the rule put in or left out of the policy. */
export function withRuleInPolicy(choices: Choices, rule: AdjustableRule, inPolicy: boolean): Choices {
  return { ...choices, [rule.rule.guid]: { ...choiceOf(choices, rule), inPolicy } };
}

/** Why a path cannot be an exclusion of this rule, or null: it must come from its Suggested exclusions or its Audit events. */
export function refusalFor(rule: AdjustableRule, path: string): string | null {
  const refused = exclusionRefusal(path);
  if (refused) return refused;
  const known = hasPath(rule.suggestedExclusions, path) || rule.rows.some((row) => row.path !== '' && pathKey(row.path) === pathKey(path));
  return known ? null : 'The path is not in the Audit events of this rule.';
}

/** The choices with a path ticked or unticked as an exclusion of the rule. Throws for a path that can never be one. */
export function withExclusion(choices: Choices, rule: AdjustableRule, path: string, ticked: boolean): Choices {
  const choice = choiceOf(choices, rule);
  const others = choice.exclusions.filter((entry) => pathKey(entry) !== pathKey(path));
  if (!ticked) return { ...choices, [rule.rule.guid]: { ...choice, exclusions: others } };
  const refused = refusalFor(rule, path);
  if (refused) throw new Error(`${path} cannot be an exclusion of ${rule.rule.name}: ${refused}`);
  return { ...choices, [rule.rule.guid]: { ...choice, exclusions: [...others, path] } };
}

/** The paths of one rule that differ from its Suggested exclusions. */
export interface RulePaths {
  rule: AsrRule;
  paths: string[];
}

/** How the User's choices differ from the Suggested policy, each list in catalogue order. */
export interface Differences {
  /** Not ready rules the User put in the policy. */
  added: AsrRule[];
  /** Ready rules the User left out of the policy. */
  leftOut: AsrRule[];
  /** Chosen exclusions, of the rules in the policy. */
  chosen: RulePaths[];
  /** Suggested exclusions the User unticked, of the rules in the policy. */
  unticked: RulePaths[];
}

export function differences(rules: readonly AdjustableRule[], choices: Choices): Differences {
  const result: Differences = { added: [], leftOut: [], chosen: [], unticked: [] };
  for (const rule of rules) {
    const choice = choiceOf(choices, rule);
    if (choice.inPolicy && !isSuggested(rule)) result.added.push(rule.rule);
    if (!choice.inPolicy && isSuggested(rule)) result.leftOut.push(rule.rule);
    if (!choice.inPolicy) continue;
    const chosen = chosenExclusions(rule, choice);
    const unticked = rule.suggestedExclusions.filter((path) => !hasPath(choice.exclusions, path));
    if (chosen.length > 0) result.chosen.push({ rule: rule.rule, paths: chosen });
    if (unticked.length > 0) result.unticked.push({ rule: rule.rule, paths: unticked });
  }
  return result;
}

/** Whether the choices differ from the Suggested policy at all. */
export const isAdjusted = (found: Differences) =>
  found.added.length + found.leftOut.length + found.chosen.length + found.unticked.length > 0;

/** Every difference as a sentence for the User, in the order added, left out, chosen, unticked. */
export function differenceLines(found: Differences): string[] {
  const names = (rules: AsrRule[]) => rules.map((rule) => rule.name).join('; ');
  return [
    ...(found.added.length > 0 ? [`Rules added by the User, though their Verdict is Not ready: ${names(found.added)}.`] : []),
    ...(found.leftOut.length > 0 ? [`Ready rules left out by the User: ${names(found.leftOut)}.`] : []),
    ...found.chosen.map(({ rule, paths }) => `Chosen exclusions for ${rule.name}: ${paths.join('; ')}.`),
    ...found.unticked.map(({ rule, paths }) => `Suggested exclusions unticked for ${rule.name}: ${paths.join('; ')}.`),
  ];
}

/** What setting a rule to Block would block, from the Audit events in the Observation window. */
export interface Impact {
  /** Audit events whose path is not excluded. */
  events: number;
  /**
   * The devices of those events, added up over their groups. A device in several groups counts
   * once per group, so this is the most it can be.
   */
  devices: number;
}

/** The Audit events of a rule that its exclusions do not cover, and their devices. */
export function impactOf(rule: AdjustableRule, exclusions: readonly string[]): Impact {
  let excludedEvents = 0;
  let devices = 0;
  for (const row of rule.rows) {
    if (row.path !== '' && hasPath(exclusions, row.path)) excludedEvents += row.group.events;
    else devices += row.group.devices;
  }
  return { events: Math.max(rule.events - excludedEvents, 0), devices };
}

/** More exclusions than the Analysis would suggest weaken the rule; the maximum decides the Verdict, not what the User may choose. */
export const hasManyExclusions = (exclusions: readonly string[]) => exclusions.length > MAX_SUGGESTED_EXCLUSIONS;

/** The policy the User adjusted, and how it differs from the Suggested policy. */
export interface AdjustedPolicy {
  /** The rules it sets to Block, in catalogue order, with their exclusions. */
  rules: BlockedRule[];
  policy: SettingsCatalogPolicy;
  fileName: string;
  differences: Differences;
}

/**
 * The Adjusted policy: the rules the User has in the policy set to Block, with the exclusions they
 * ticked. Null when no rule is in it. Throws when an exclusion is in a User-writable location, is one
 * Intune refuses, or is not in the rule's Audit events or Suggested exclusions.
 */
export function adjustedPolicy(rules: readonly AdjustableRule[], choices: Choices, created: Date): AdjustedPolicy | null {
  const blocked = rules.flatMap((rule): BlockedRule[] => {
    const choice = choiceOf(choices, rule);
    if (!choice.inPolicy) return [];
    for (const path of choice.exclusions) {
      const refused = refusalFor(rule, path);
      if (refused) throw new Error(`${rule.rule.name} has an exclusion that is not allowed (${refused}): ${path}`);
    }
    return [{ rule: rule.rule, exclusions: choice.exclusions }];
  });
  if (blocked.length === 0) return null;

  const found = differences(rules, choices);
  const date = localDate(created);
  const description = [
    `Adjusted by the User on ${date} from the policy ASR Compass suggested. Sets the ASR rules in it to Block, with their exclusions. Rules that are not in it are left as other policies set them.`,
    'It differs from the Suggested policy:',
    ...differenceLines(found),
  ].join(' ');
  return {
    rules: blocked,
    policy: blockPolicy(blocked, `ASR Compass adjusted policy ${date}`, description),
    fileName: policyFileName(date),
    differences: found,
  };
}
