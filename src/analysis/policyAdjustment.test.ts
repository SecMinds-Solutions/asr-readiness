import { ASR_RULES, type AsrRule } from './asrRules';
import type { AuditEventGroup, AuditEvents, RuleAuditEvents } from './auditEvents';
import {
  adjustableRules,
  adjustedPolicy,
  choiceOf,
  differenceLines,
  differences,
  hasManyExclusions,
  impactOf,
  isAdjusted,
  isExcluded,
  suggestedChoices,
  withExclusion,
  withRuleInPolicy,
  type AdjustableRule,
  type Choices,
} from './policyAdjustment';
import { suggestedPolicy } from './suggestedPolicy';
import { MAX_SUGGESTED_EXCLUSIONS } from './thresholds';
import type { RuleAssessment, Verdict } from './verdicts';

const ruleOf = (guid: string): AsrRule => {
  const found = ASR_RULES.find((entry) => entry.guid === guid);
  if (!found) throw new Error(`No rule ${guid}`);
  return found;
};

const ADOBE = ruleOf('7674ba52-37eb-4a4f-a9a1-f0f9a1619a2c');
const WMI = ruleOf('e6db77e5-3df2-4cf1-b95a-636979351e5b');
const OFFICE = ruleOf('d4f940ab-401b-4efc-aadc-ad5f3c50688a');
const USB = ruleOf('b2b3f03d-6a65-4f7b-a9c7-1c7ef74a9ba4');
const DRIVERS = ruleOf('56a863a9-875e-4185-98a7-b882c64b5ce5');

const coverage = { auditDevices: 40, devices: 50 };
const PROGRAM = 'C:\\Program Files\\Contoso';

const verdict = (rule: AsrRule, value: Verdict, paths: string[] = []): RuleAssessment => ({
  kind: 'verdict',
  rule,
  verdict: value,
  reason: 'reason',
  paths,
  coverage,
});

const group = (path: string, events: number, devices: number, applicationFolder = PROGRAM): AuditEventGroup => ({
  application: 'app.exe',
  applicationFolder,
  path,
  events,
  devices,
});

const ruleEvents = (rule: AsrRule, groups: AuditEventGroup[], complete = true): RuleAuditEvents => ({
  rule,
  events: groups.reduce((sum, entry) => sum + entry.events, 0) + (complete ? 0 : 7),
  groups,
  totalGroups: groups.length + (complete ? 0 : 1),
  complete,
});

const VIEWER = `${PROGRAM}\\viewer.exe`;
const CMD = 'C:\\Windows\\System32\\cmd.exe';
const MACRO = `${PROGRAM}\\macro.dll`;
const DOWNLOAD = 'C:\\Users\\alex\\Downloads\\macro.dll';

/** Adobe is Ready with exclusions, WMI Ready to block, Office Not ready; USB and Drivers cannot be adjusted. */
const assessments: RuleAssessment[] = [
  verdict(WMI, 'Ready to block'),
  verdict(ADOBE, 'Ready with exclusions', [VIEWER, CMD]),
  verdict(OFFICE, 'Not ready'),
  verdict(USB, 'No evidence'),
  { kind: 'already-blocking', rule: DRIVERS, reason: 'reason', coverage: null },
];

const auditEvents: AuditEvents = {
  rules: [
    ruleEvents(WMI, []),
    ruleEvents(ADOBE, [group(VIEWER, 30, 4), group(CMD, 10, 2)]),
    ruleEvents(OFFICE, [
      group(MACRO, 50, 6),
      group(DOWNLOAD, 20, 3),
      group('', 5, 1),
      group(`${PROGRAM}\\a|b.dll`, 4, 1),
      group(`${PROGRAM}\\plugin.dll`, 3, 2, 'C:\\Users\\alex\\AppData\\Local'),
      group(`${PROGRAM}\\other.dll`, 2, 1, ''),
    ]),
  ],
  notInAdvancedHunting: [],
};

const rules = adjustableRules(assessments, auditEvents);
const adjustable = (rule: AsrRule): AdjustableRule => {
  const found = rules.find((entry) => entry.rule.guid === rule.guid);
  if (!found) throw new Error(`${rule.name} is not adjustable`);
  return found;
};
const created = new Date(2026, 10, 18, 10, 15);
const suggested = suggestedChoices(rules);

describe('adjustableRules', () => {
  it('holds the ready and Not ready rules in catalogue order, and not No evidence or Already blocking ones', () => {
    expect(rules.map((entry) => [entry.rule, entry.verdict])).toEqual([
      [WMI, 'Ready to block'],
      [ADOBE, 'Ready with exclusions'],
      [OFFICE, 'Not ready'],
    ]);
  });

  it('shows every row, and refuses an empty path, a User-writable location and a path Intune refuses with the reason', () => {
    const office = adjustable(OFFICE);
    expect(office.rows).toHaveLength(6);
    const refused = office.rows.map((row) => row.refused);
    expect(refused[0]).toBeNull();
    expect(refused[1]).toMatch(/User-writable location \(the Downloads folder\)/);
    expect(refused[2]).toMatch(/no path/);
    expect(refused[3]).toMatch(/Intune does not take it as an exclusion: it contains \|/);
  });

  it('lets a row be ticked with a note when its application runs from a User-writable location or an unknown folder', () => {
    const [, , , , plugin, other] = adjustable(OFFICE).rows;
    expect(plugin?.refused).toBeNull();
    expect(plugin?.note).toMatch(/User-writable location \(AppData\)/);
    expect(other?.refused).toBeNull();
    expect(other?.note).toMatch(/does not record/);
    expect(adjustable(OFFICE).rows[0]?.note).toBeNull();
  });

  it('marks a rule whose Audit events were not all read as incomplete', () => {
    const incomplete = adjustableRules(assessments, { ...auditEvents, rules: [ruleEvents(OFFICE, [group(MACRO, 1, 1)], false)] });
    expect(incomplete.find((entry) => entry.rule === OFFICE)?.complete).toBe(false);
    expect(adjustable(OFFICE).complete).toBe(true);
  });
});

describe('choices', () => {
  it('start as the Suggested policy, which is not adjusted', () => {
    expect(suggested[WMI.guid]).toEqual({ inPolicy: true, exclusions: [] });
    expect(suggested[ADOBE.guid]).toEqual({ inPolicy: true, exclusions: [VIEWER, CMD] });
    expect(suggested[OFFICE.guid]).toEqual({ inPolicy: false, exclusions: [] });
    expect(isAdjusted(differences(rules, suggested))).toBe(false);
  });

  it('record a rule left out, a rule added, a Chosen exclusion and an unticked Suggested exclusion', () => {
    let choices: Choices = suggested;
    choices = withRuleInPolicy(choices, adjustable(WMI), false);
    choices = withRuleInPolicy(choices, adjustable(OFFICE), true);
    choices = withExclusion(choices, adjustable(OFFICE), MACRO, true);
    choices = withExclusion(choices, adjustable(ADOBE), CMD, false);
    expect(differences(rules, choices)).toEqual({
      added: [OFFICE],
      leftOut: [WMI],
      chosen: [{ rule: OFFICE, paths: [MACRO] }],
      unticked: [{ rule: ADOBE, paths: [CMD] }],
    });
    expect(isExcluded(choiceOf(choices, adjustable(OFFICE)), MACRO.toUpperCase().replace(/\\/g, '/'))).toBe(true);
  });

  it('are no longer adjusted once every change is undone', () => {
    let choices = withExclusion(suggested, adjustable(ADOBE), VIEWER, false);
    choices = withExclusion(choices, adjustable(ADOBE), VIEWER, true);
    choices = withRuleInPolicy(withRuleInPolicy(choices, adjustable(OFFICE), true), adjustable(OFFICE), false);
    expect(isAdjusted(differences(rules, choices))).toBe(false);
  });

  it('refuse to tick an empty path, a User-writable location, a path Intune refuses or a path not in the Audit events', () => {
    const office = adjustable(OFFICE);
    for (const path of ['', DOWNLOAD, `${PROGRAM}\\a|b.dll`, `${PROGRAM}\\typed.dll`]) {
      expect(() => withExclusion(suggested, office, path, true)).toThrow(/cannot be an exclusion/);
    }
  });

  it('let a path from the rule\'s Audit events be ticked in any case', () => {
    const choices = withExclusion(suggested, adjustable(OFFICE), MACRO.toLowerCase(), true);
    expect(choices[OFFICE.guid]?.exclusions).toEqual([MACRO.toLowerCase()]);
  });
});

describe('a Suggested exclusion Intune does not take', () => {
  // The Verdicts no longer give one (#75), but the Adjusted policy checks again rather than trusts.
  const PIPE = `${PROGRAM}\\a|b.dll`;
  const withPipe = adjustableRules([verdict(WMI, 'Ready to block'), verdict(ADOBE, 'Ready with exclusions', [PIPE])], {
    rules: [ruleEvents(WMI, []), ruleEvents(ADOBE, [group(PIPE, 3, 1)])],
    notInAdvancedHunting: [],
  });
  const [wmi, adobe] = withPipe as [AdjustableRule, AdjustableRule];

  it('cannot be ticked again once unticked', () => {
    const unticked = withExclusion(suggestedChoices(withPipe), adobe, PIPE, false);
    expect(() => withExclusion(unticked, adobe, PIPE, true)).toThrow(/Intune does not take it/);
  });

  it('makes the builder refuse an Adjusted policy that keeps it', () => {
    const choices = withRuleInPolicy(suggestedChoices(withPipe), wmi, false);
    expect(() => adjustedPolicy(withPipe, choices, created)).toThrow(/not allowed \(Intune does not take it/);
  });
});

describe('impactOf', () => {
  const office = adjustable(OFFICE);
  const tickable = office.rows.filter((row) => row.refused === null).map((row) => row.path);

  it('counts every Audit event and device when no path is ticked', () => {
    expect(impactOf(office, [])).toEqual({ events: 84, devices: 14 });
  });

  it('leaves out the events and devices of the ticked paths', () => {
    expect(impactOf(office, [MACRO])).toEqual({ events: 34, devices: 8 });
  });

  it('counts only the paths that cannot be ticked when every tickable path is ticked', () => {
    expect(impactOf(office, tickable)).toEqual({ events: 29, devices: 5 });
  });

  it('is nothing for a rule whose Suggested exclusions cover all its Audit events', () => {
    expect(impactOf(adjustable(ADOBE), [VIEWER, CMD])).toEqual({ events: 0, devices: 0 });
  });

  it('counts Audit events that were not read as blocked', () => {
    const [incomplete] = adjustableRules([verdict(OFFICE, 'Not ready')], { ...auditEvents, rules: [ruleEvents(OFFICE, [group(MACRO, 10, 1)], false)] });
    expect(impactOf(incomplete as AdjustableRule, [MACRO]).events).toBe(7);
  });
});

describe('hasManyExclusions', () => {
  it(`warns above ${MAX_SUGGESTED_EXCLUSIONS} exclusions, not at it`, () => {
    expect(hasManyExclusions(Array.from({ length: MAX_SUGGESTED_EXCLUSIONS }, (_, index) => `p${index}`))).toBe(false);
    expect(hasManyExclusions(Array.from({ length: MAX_SUGGESTED_EXCLUSIONS + 1 }, (_, index) => `p${index}`))).toBe(true);
  });
});

describe('adjustedPolicy', () => {
  const adjusted = (() => {
    let choices: Choices = suggested;
    choices = withRuleInPolicy(choices, adjustable(WMI), false);
    choices = withRuleInPolicy(choices, adjustable(OFFICE), true);
    choices = withExclusion(choices, adjustable(OFFICE), MACRO, true);
    return withExclusion(choices, adjustable(ADOBE), CMD, false);
  })();

  it('is named Adjusted policy, keeps the file name and lists every difference in its description', () => {
    const result = adjustedPolicy(rules, adjusted, created);
    expect(result?.policy.name).toBe('ASR Compass adjusted policy 2026-11-18');
    expect(result?.fileName).toBe(suggestedPolicy(assessments, created)?.fileName);
    const { description } = result?.policy ?? { description: '' };
    expect(description).toContain(`Rules added by the User, though their Verdict is Not ready: ${OFFICE.name}.`);
    expect(description).toContain(`Ready rules left out by the User: ${WMI.name}.`);
    expect(description).toContain(`Chosen exclusions for ${OFFICE.name}: ${MACRO}.`);
    expect(description).toContain(`Suggested exclusions unticked for ${ADOBE.name}: ${CMD}.`);
  });

  it('sets the rules in it to Block with the ticked exclusions, in catalogue order', () => {
    const result = adjustedPolicy(rules, adjusted, created);
    expect(result?.rules).toEqual([
      { rule: ADOBE, exclusions: [VIEWER] },
      { rule: OFFICE, exclusions: [MACRO] },
    ]);
    const settings = JSON.stringify(result?.policy.settings);
    expect(settings).toContain(`${OFFICE.intuneSetting}_block`);
    expect(settings).not.toContain(WMI.intuneSetting);
    expect(settings).toContain(JSON.stringify(MACRO));
    expect(settings).not.toContain(JSON.stringify(CMD));
  });

  it('builds the same settings as the Suggested policy for unadjusted choices', () => {
    expect(adjustedPolicy(rules, suggested, created)?.policy.settings).toEqual(suggestedPolicy(assessments, created)?.policy.settings);
  });

  it('is null when no rule is in it', () => {
    let choices = withRuleInPolicy(suggested, adjustable(WMI), false);
    choices = withRuleInPolicy(choices, adjustable(ADOBE), false);
    expect(adjustedPolicy(rules, choices, created)).toBeNull();
  });

  it('refuses an exclusion in a User-writable location, one Intune refuses or one not in the Audit events', () => {
    for (const path of [DOWNLOAD, `${PROGRAM}\\a|b.dll`, `${PROGRAM}\\typed.dll`]) {
      const choices: Choices = { ...suggested, [OFFICE.guid]: { inPolicy: true, exclusions: [path] } };
      expect(() => adjustedPolicy(rules, choices, created)).toThrow(/not allowed/);
    }
  });

  it('describes the differences in the order added, left out, chosen, unticked', () => {
    expect(differenceLines(differences(rules, adjusted)).map((line) => line.split(' ')[0])).toEqual(['Rules', 'Ready', 'Chosen', 'Suggested']);
  });
});
