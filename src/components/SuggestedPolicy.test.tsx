import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ASR_RULES, type AsrRule } from '../analysis/asrRules';
import type { AuditEventGroup, AuditEvents, RuleAuditEvents } from '../analysis/auditEvents';
import { suggestedPolicy } from '../analysis/suggestedPolicy';
import { MAX_SUGGESTED_EXCLUSIONS } from '../analysis/thresholds';
import type { RuleAssessment } from '../analysis/verdicts';
import { ROWS_PER_PAGE } from './PolicyRule';
import { SuggestedPolicyView } from './SuggestedPolicy';

const ruleOf = (guid: string): AsrRule => {
  const found = ASR_RULES.find((entry) => entry.guid === guid);
  if (!found) throw new Error(`No rule ${guid}`);
  return found;
};

const LSASS = ruleOf('9e6c4e1f-7d60-472f-ba1a-a39ef669e4b2');
const WMI = ruleOf('e6db77e5-3df2-4cf1-b95a-636979351e5b');
const OFFICE = ruleOf('d4f940ab-401b-4efc-aadc-ad5f3c50688a');
const USB = ruleOf('b2b3f03d-6a65-4f7b-a9c7-1c7ef74a9ba4');

const coverage = { auditDevices: 40, devices: 50 };
const AGENT = 'C:\\Program Files\\Contoso\\agent.exe';
const MARKUP = 'C:\\Program Files\\<b>Contoso</b>\\macro.dll';
const MACRO = 'C:\\Program Files\\Contoso\\macro.dll';
const DOWNLOAD = 'C:\\Users\\alex\\Downloads\\macro.dll';

const assessments: RuleAssessment[] = [
  { kind: 'verdict', rule: LSASS, verdict: 'Ready with exclusions', reason: 'r', paths: [AGENT], coverage },
  { kind: 'verdict', rule: WMI, verdict: 'Ready to block', reason: 'r', paths: [], coverage },
  { kind: 'verdict', rule: OFFICE, verdict: 'Not ready', reason: 'Audit events come from a User-writable location.', paths: [], coverage },
  { kind: 'verdict', rule: USB, verdict: 'No evidence', reason: 'r', paths: [], coverage },
];

const group = (path: string, events: number, devices: number): AuditEventGroup => ({
  application: 'winword.exe',
  applicationFolder: 'C:\\Program Files\\Microsoft Office',
  path,
  events,
  devices,
});

const ruleEvents = (rule: AsrRule, groups: AuditEventGroup[], complete = true): RuleAuditEvents => ({
  rule,
  events: groups.reduce((sum, entry) => sum + entry.events, 0),
  groups,
  totalGroups: groups.length,
  complete,
});

const lsassGroup: AuditEventGroup = { application: 'agent.exe', applicationFolder: 'C:\\Program Files\\Contoso', path: 'C:\\Windows\\System32\\lsass.exe', events: 9, devices: 3 };

const officeGroups = [group(MACRO, 50, 6), group(DOWNLOAD, 20, 3), group(MARKUP, 1, 1)];
const eventsWith = (office: RuleAuditEvents): AuditEvents => ({
  rules: [ruleEvents(LSASS, [lsassGroup]), ruleEvents(WMI, []), office],
  notInAdvancedHunting: [],
});
const auditEvents = eventsWith(ruleEvents(OFFICE, officeGroups));

const view = (events: AuditEvents = auditEvents, list: RuleAssessment[] = assessments, copyText = vi.fn().mockResolvedValue(undefined)) => {
  const saveFile = vi.fn();
  const result = render(<SuggestedPolicyView assessments={list} auditEvents={events} saveFile={saveFile} copyText={copyText} />);
  return { ...result, saveFile, copyText };
};
const alertTitled = (title: string) => screen.getAllByRole('alert').find((alert) => within(alert).queryByText(title));

const section = (rule: AsrRule) => screen.getByRole('region', { name: rule.name });
const openAuditEvents = (rule: AsrRule) => fireEvent.click(within(section(rule)).getByText(/^Audit events:/));
const downloadButton = () => screen.getByRole('button', { name: /^Download/ });
const savedJson = (saveFile: ReturnType<typeof vi.fn>) => {
  const [fileName, contents] = saveFile.mock.calls.at(-1) as [string, string];
  return { fileName, contents, json: JSON.parse(contents) as { name: string; description: string } };
};

describe('SuggestedPolicyView', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows the ready rules in the Suggested policy and the Not ready rules below it, but no No evidence rule', () => {
    const { container } = view();
    const heading = screen.getByRole('heading', { name: 'In the Suggested policy' });
    const notIn = screen.getByRole('heading', { name: 'Not in the Suggested policy' });
    expect(heading.compareDocumentPosition(section(LSASS)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notIn.compareDocumentPosition(section(OFFICE)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(section(OFFICE).compareDocumentPosition(section(LSASS)) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(within(section(LSASS)).getByRole('checkbox', { name: /agent\.exe \(Suggested exclusion\)/ })).toBeChecked();
    openAuditEvents(OFFICE);
    expect(within(section(OFFICE)).getByText(MARKUP)).toBeInTheDocument();
    expect(within(section(WMI)).getByText('40 of 50 devices', { exact: false })).toBeInTheDocument();
    expect(within(section(OFFICE)).getByText('Audit events come from a User-writable location.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: USB.name })).toBeNull();
    expect(container.querySelector('b')).toBeNull();
  });

  it('says in one line that a rule without Audit events blocks nothing, instead of exclusions, impact and table', () => {
    view();
    const wmi = section(WMI);
    const line = within(wmi).getByText('No Audit events in the last 30 days: nothing to block or exclude.');
    expect(within(wmi).queryByText('No exclusions.')).toBeNull();
    expect(within(wmi).queryByText(/will be blocked/)).toBeNull();
    expect(within(wmi).queryByText(/^Audit events:/)).toBeNull();
    expect(within(wmi).getByRole('button', { name: 'Leave out of the policy' })).toHaveAttribute('aria-describedby', line.id);
    fireEvent.click(within(wmi).getByRole('button', { name: 'Leave out of the policy' }));
    expect(within(section(WMI)).getByText('No Audit events in the last 30 days: nothing to block or exclude.')).toBeInTheDocument();
    expect(within(section(WMI)).getByText('Left out by you')).toBeInTheDocument();
  });

  it('does not say a rule blocks nothing when its Audit events were not all read', () => {
    const events: AuditEvents = { ...auditEvents, rules: auditEvents.rules.map((entry) => (entry.rule === WMI ? { ...entry, events: 12, complete: false } : entry)) };
    view(events);
    const wmi = section(WMI);
    expect(within(wmi).queryByText(/nothing to block or exclude/)).toBeNull();
    expect(within(wmi).getByText('The Audit events are incomplete')).toBeInTheDocument();
  });

  it('says in its introduction that the Verdicts speak for their Coverage, nothing changes in the Tenant and choices are not kept', () => {
    view();
    expect(screen.getByText(/Each Verdict speaks only for the devices in its Coverage/)).toBeInTheDocument();
    expect(screen.getByText(/ASR Compass changes nothing in your Tenant/)).toBeInTheDocument();
    expect(screen.getByText(/your choices are gone when you reload the page/)).toBeInTheDocument();
  });

  it('downloads the unadjusted Suggested policy byte for byte as before, without a confirmation', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 18, 10, 15));
    const { saveFile } = view();
    expect(screen.queryByRole('checkbox', { name: /I understand/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reset to suggested' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download Suggested policy' }));
    const expected = suggestedPolicy(assessments, new Date());
    expect(saveFile).toHaveBeenCalledWith(expected?.fileName, `${JSON.stringify(expected?.policy, null, 2)}\n`);
  });

  it('makes an Adjusted policy when a rule is left out, and asks for confirmation before the download', () => {
    const { saveFile } = view();
    fireEvent.click(within(section(WMI)).getByRole('button', { name: 'Leave out of the policy' }));
    expect(within(section(WMI)).getByText('Left out by you')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Rules the Adjusted policy sets/ })).toBeInTheDocument();
    expect(screen.getByText(`Ready rules left out by the User: ${WMI.name}.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download Adjusted policy' })).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'I understand this policy differs from the Suggested policy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download Adjusted policy' }));
    const { fileName, contents, json } = savedJson(saveFile);
    expect(fileName).toMatch(/^asr-compass-suggested-policy-\d{4}-\d{2}-\d{2}\.json$/);
    expect(json.name).toMatch(/^ASR Compass adjusted policy /);
    expect(json.description).toContain(`Ready rules left out by the User: ${WMI.name}.`);
    expect(contents).not.toContain(`${WMI.intuneSetting}_block`);
    expect(contents).toContain(`${LSASS.intuneSetting}_block`);
  });

  it('adds a Not ready rule with "Added by you", keeps its Verdict and shows what it will block', () => {
    view();
    const office = section(OFFICE);
    expect(within(office).getByText('If you add it: 71 Audit events from up to 10 devices will be blocked, judged by the last 30 days.')).toBeInTheDocument();
    const add = within(office).getByRole('button', { name: 'Add to policy' });
    expect(add).toBeEnabled();
    expect(add).toHaveAccessibleDescription(/71 Audit events/);
    fireEvent.click(add);
    expect(within(office).getByText('Added by you')).toBeInTheDocument();
    expect(within(office).getByText('Not ready')).toBeInTheDocument();
    expect(within(office).getByText('71 Audit events from up to 10 devices will be blocked, judged by the last 30 days.')).toBeInTheDocument();
    expect(within(office).getByRole('button', { name: 'Remove from the policy' })).toBeInTheDocument();
  });

  it('lets a path from the Audit events be ticked as a Chosen exclusion, but not a User-writable one', () => {
    const { saveFile } = view();
    openAuditEvents(OFFICE);
    const office = section(OFFICE);
    const downloads = within(office).getByRole('checkbox', { name: `Exclude ${DOWNLOAD} from ${OFFICE.name}` });
    expect(downloads).toBeDisabled();
    expect(downloads).toHaveAccessibleDescription(/User-writable location \(the Downloads folder\)/);
    const markup = within(office).getByRole('checkbox', { name: `Exclude ${MARKUP} from ${OFFICE.name}` });
    expect(markup).toBeDisabled();
    expect(markup).toHaveAccessibleDescription(/Intune does not take it as an exclusion: it contains >/);

    fireEvent.click(within(office).getByRole('button', { name: 'Add to policy' }));
    fireEvent.click(within(office).getByRole('checkbox', { name: `Exclude ${MACRO} from ${OFFICE.name}` }));
    expect(within(office).getByRole('checkbox', { name: /macro\.dll \(Chosen exclusion\)/ })).toBeChecked();
    expect(within(office).getByText('21 Audit events from up to 4 devices will be blocked, judged by the last 30 days.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: /I understand/ }));
    fireEvent.click(downloadButton());
    const { json } = savedJson(saveFile);
    expect(json.description).toContain(`Chosen exclusions for ${OFFICE.name}: ${MACRO}.`);
    expect(json.description).toContain(`Rules added by the User, though their Verdict is Not ready: ${OFFICE.name}.`);
  });

  it('moves focus to the rule when an unticked Chosen exclusion leaves the list', () => {
    view();
    openAuditEvents(OFFICE);
    fireEvent.click(within(section(OFFICE)).getByRole('checkbox', { name: `Exclude ${MACRO} from ${OFFICE.name}` }));
    fireEvent.click(within(section(OFFICE)).getByRole('checkbox', { name: /macro\.dll \(Chosen exclusion\)/ }));
    expect(screen.getByRole('heading', { name: OFFICE.name })).toHaveFocus();
  });

  it('says what putting a left-out rule back would block', () => {
    view();
    fireEvent.click(within(section(LSASS)).getByRole('button', { name: 'Leave out of the policy' }));
    expect(within(section(LSASS)).getByText(/^If you put it back: /)).toBeInTheDocument();
  });

  it('records an unticked Suggested exclusion', () => {
    view();
    fireEvent.click(within(section(LSASS)).getByRole('checkbox', { name: /Suggested exclusion/ }));
    expect(screen.getByText(`Suggested exclusions unticked for ${LSASS.name}: ${AGENT}.`)).toBeInTheDocument();
  });

  it('shows every row that was read, a page at a time', () => {
    const many = Array.from({ length: ROWS_PER_PAGE + 5 }, (_, index) => group(`C:\\Program Files\\Contoso\\file${index}.dll`, 100 - index, 1));
    view(eventsWith(ruleEvents(OFFICE, many)));
    openAuditEvents(OFFICE);
    const office = section(OFFICE);
    expect(within(office).getByText('Audit events: 30 applications and paths')).toBeInTheDocument();
    expect(within(office).getAllByRole('checkbox', { name: /^Exclude / })).toHaveLength(ROWS_PER_PAGE);
    fireEvent.click(within(office).getByRole('button', { name: '2' }));
    expect(within(office).getAllByRole('checkbox', { name: /^Exclude / })).toHaveLength(5);
    expect(within(office).getByText('C:\\Program Files\\Contoso\\file29.dll')).toBeInTheDocument();
  });

  it('warns that incomplete Audit events can block more than shown, and not when they are complete', () => {
    view(eventsWith(ruleEvents(OFFICE, officeGroups, false)));
    expect(within(section(OFFICE)).getByText('The Audit events are incomplete')).toBeInTheDocument();
    expect(within(section(LSASS)).queryByText('The Audit events are incomplete')).toBeNull();
  });

  it(`warns above ${MAX_SUGGESTED_EXCLUSIONS} exclusions for a rule, not at it`, () => {
    const six = Array.from({ length: MAX_SUGGESTED_EXCLUSIONS + 1 }, (_, index) => group(`C:\\Program Files\\Contoso\\file${index}.dll`, 10, 1));
    view(eventsWith(ruleEvents(OFFICE, six)));
    openAuditEvents(OFFICE);
    const office = section(OFFICE);
    for (let index = 0; index < MAX_SUGGESTED_EXCLUSIONS; index += 1) {
      fireEvent.click(within(office).getByRole('checkbox', { name: `Exclude C:\\Program Files\\Contoso\\file${index}.dll from ${OFFICE.name}` }));
    }
    expect(within(office).queryByText('Many exclusions weaken the rule')).toBeNull();
    fireEvent.click(within(office).getByRole('checkbox', { name: `Exclude C:\\Program Files\\Contoso\\file${MAX_SUGGESTED_EXCLUSIONS}.dll from ${OFFICE.name}` }));
    expect(within(office).getByText('Many exclusions weaken the rule')).toBeInTheDocument();
  });

  it('resets to the Suggested policy and moves focus to the first block', () => {
    view();
    fireEvent.click(within(section(WMI)).getByRole('button', { name: 'Leave out of the policy' }));
    fireEvent.click(within(section(OFFICE)).getByRole('button', { name: 'Add to policy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to suggested' }));
    expect(screen.getByRole('button', { name: 'Download Suggested policy' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Reset to suggested' })).toBeNull();
    expect(within(section(OFFICE)).getByRole('button', { name: 'Add to policy' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'In the Suggested policy' })).toHaveFocus();
  });

  it('starts from the Suggested policy after a reload, and writes nothing to browser storage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { unmount } = view();
    fireEvent.click(within(section(WMI)).getByRole('button', { name: 'Leave out of the policy' }));
    openAuditEvents(OFFICE);
    fireEvent.click(within(section(OFFICE)).getByRole('checkbox', { name: `Exclude ${MACRO} from ${OFFICE.name}` }));
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    unmount();
    view();
    expect(screen.getByRole('button', { name: 'Download Suggested policy' })).toBeEnabled();
  });

  it('offers no download when no rule is in the policy', () => {
    view();
    fireEvent.click(within(section(WMI)).getByRole('button', { name: 'Leave out of the policy' }));
    fireEvent.click(within(section(LSASS)).getByRole('button', { name: 'Leave out of the policy' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I understand/ }));
    expect(screen.getByText('No rule is in the policy, so there is nothing to download.')).toBeInTheDocument();
    expect(downloadButton()).toBeDisabled();
  });

  it('lets the User add a Not ready rule when no rule is ready', () => {
    view(auditEvents, [assessments[2] as RuleAssessment]);
    expect(screen.getByText(/the Suggested policy sets no rule to Block/)).toBeInTheDocument();
    expect(downloadButton()).toBeDisabled();
    fireEvent.click(within(section(OFFICE)).getByRole('button', { name: 'Add to policy' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I understand/ }));
    expect(screen.getByRole('button', { name: 'Download Adjusted policy' })).toBeEnabled();
  });

  it('explains how to import and assign the policy, advises a pilot group first and warns about a Conflict', () => {
    view();
    expect(screen.getByText(/Import policy/)).toBeInTheDocument();
    expect(screen.getByText(/pilot group of devices first/)).toBeInTheDocument();
    expect(screen.getByText(/Intune sees a Conflict and applies neither Rule mode/)).toBeInTheDocument();
  });

  it('warns before the download to check the per-rule exclusions after import, and where to add missing ones', () => {
    view();
    const alert = alertTitled('Check the per-rule exclusions after import');
    expect(alert).toHaveTextContent(/may arrive without its per-rule exclusions/);
    expect(alert).toHaveTextContent(/Do not assign the policy while a rule misses its Suggested exclusions/);
    expect(alert).toHaveTextContent(/set the rule to Block in an endpoint security policy/);
    expect(alert?.compareDocumentPosition(downloadButton())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText(/Check that every rule with Suggested exclusions has them as per-rule exclusions/)).toBeInTheDocument();
  });

  it('copies the Suggested exclusions of one rule, one per line, and says so', async () => {
    const twoPaths: RuleAssessment[] = [
      { kind: 'verdict', rule: LSASS, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Program Files\\A\\a.exe', 'C:\\Program Files\\B\\b.exe'], coverage },
      { kind: 'verdict', rule: WMI, verdict: 'Ready to block', reason: 'r', paths: [], coverage },
    ];
    const { copyText } = view(auditEvents, twoPaths);
    expect(screen.queryByRole('button', { name: `Copy the Suggested exclusions for ${WMI.name}` })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Copy the Suggested exclusions for ${LSASS.name}` }));
    expect(copyText).toHaveBeenCalledWith('C:\\Program Files\\A\\a.exe\nC:\\Program Files\\B\\b.exe');
    expect(await screen.findByText(`Copied the Suggested exclusions for ${LSASS.name}.`)).toBeInTheDocument();
  });

  it('says when the Suggested exclusions could not be copied', async () => {
    view(auditEvents, assessments, vi.fn().mockRejectedValue(new Error('Clipboard access was denied.')));
    fireEvent.click(screen.getByRole('button', { name: `Copy the Suggested exclusions for ${LSASS.name}` }));
    await waitFor(() =>
      expect(screen.getAllByRole('alert').find((alert) => within(alert).queryByText(/Could not copy/))).toHaveTextContent(
        `Could not copy the Suggested exclusions for ${LSASS.name}. Clipboard access was denied. Select them in the list and copy them yourself.`,
      ),
    );
  });

  it('copies the exclusions of the Adjusted policy, Chosen exclusions included', () => {
    const { copyText } = view();
    fireEvent.click(within(section(OFFICE)).getByRole('button', { name: 'Add to policy' }));
    openAuditEvents(OFFICE);
    fireEvent.click(within(section(OFFICE)).getByRole('checkbox', { name: `Exclude ${MACRO} from ${OFFICE.name}` }));
    expect(screen.getByRole('heading', { name: 'Exclusions to copy' })).toBeInTheDocument();
    expect(alertTitled('Check the per-rule exclusions after import')).toHaveTextContent(/misses its exclusions/);
    fireEvent.click(screen.getByRole('button', { name: `Copy the exclusions for ${OFFICE.name}` }));
    expect(copyText).toHaveBeenCalledWith(MACRO);
  });

  it('gives no exclusions warning or copy buttons when no rule in the policy has exclusions', () => {
    view(auditEvents, [assessments[1] as RuleAssessment]);
    expect(screen.queryByText('Check the per-rule exclusions after import')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Download Suggested policy' })).toBeEnabled();
  });

  it('offers no download when a Suggested exclusion is one Intune does not take, and shows its path as text', () => {
    const invalid: RuleAssessment[] = [
      { kind: 'verdict', rule: LSASS, verdict: 'Ready with exclusions', reason: 'r', paths: [MARKUP], coverage },
    ];
    const { container } = view(auditEvents, invalid);
    expect(screen.getByText(/could not be made.*Intune does not take.*<b>Contoso<\/b>/)).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('says there is no Suggested policy yet when no rule is ready or Not ready', () => {
    view(auditEvents, [assessments[3] as RuleAssessment]);
    expect(screen.getByText('No Suggested policy yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('offers no download when a Suggested exclusion is in a User-writable location', () => {
    const unsafe: RuleAssessment[] = [
      { kind: 'verdict', rule: LSASS, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Users\\alex\\AppData\\agent.exe'], coverage },
    ];
    view(auditEvents, unsafe);
    expect(screen.getByText(/could not be made/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });
});
