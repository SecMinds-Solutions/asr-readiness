import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ASR_RULES } from '../analysis/asrRules';
import type { RuleAssessment } from '../analysis/verdicts';
import { SuggestedPolicyView } from './SuggestedPolicy';

const [drivers, lsass, wmi] = ASR_RULES as [(typeof ASR_RULES)[number], (typeof ASR_RULES)[number], (typeof ASR_RULES)[number]];
const coverage = { auditDevices: 40, devices: 50 };

const assessments: RuleAssessment[] = [
  { kind: 'verdict', rule: drivers, verdict: 'Not ready', reason: 'r', paths: [], coverage },
  { kind: 'verdict', rule: lsass, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Program Files\\<b Contoso\\agent.exe'], coverage },
  { kind: 'verdict', rule: wmi, verdict: 'Ready to block', reason: 'r', paths: [], coverage },
];

const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr') as HTMLElement;

describe('SuggestedPolicyView', () => {
  it('lists the rules it sets to Block with their Suggested exclusions as text, and not the rules that are not ready', () => {
    const { container } = render(<SuggestedPolicyView assessments={assessments} saveFile={vi.fn()} />);
    expect(within(rowOf(lsass.name)).getByText('C:\\Program Files\\<b Contoso\\agent.exe')).toBeInTheDocument();
    expect(within(rowOf(wmi.name)).getByText('None')).toBeInTheDocument();
    expect(within(rowOf(wmi.name)).getByText('Ready to block')).toBeInTheDocument();
    expect(within(rowOf(wmi.name)).getByText('40 of 50 devices')).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: drivers.name })).toBeNull();
    // The table and the copy list both show the path; neither renders it as markup.
    expect(screen.getAllByText('C:\\Program Files\\<b Contoso\\agent.exe')).toHaveLength(2);
    expect(container.querySelector('b')).toBeNull();
  });

  it('downloads the Suggested policy as JSON with the ready rules set to Block', () => {
    const saveFile = vi.fn();
    render(<SuggestedPolicyView assessments={assessments} saveFile={saveFile} />);
    fireEvent.click(screen.getByRole('button', { name: /Download Suggested policy/ }));
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [fileName, contents] = saveFile.mock.calls[0] as [string, string];
    expect(fileName).toMatch(/^asr-compass-suggested-policy-\d{4}-\d{2}-\d{2}\.json$/);
    const json = JSON.parse(contents) as { platforms: string };
    expect(json.platforms).toBe('windows10');
    expect(contents).toContain(`${wmi.intuneSetting}_block`);
    expect(contents).toContain(`${lsass.intuneSetting}_block`);
    expect(contents).not.toContain(drivers.intuneSetting);
  });

  it('explains how to import and assign the policy, advises a pilot group first and warns about a Conflict', () => {
    render(<SuggestedPolicyView assessments={assessments} saveFile={vi.fn()} />);
    expect(screen.getByText(/Import policy/)).toBeInTheDocument();
    expect(screen.getByText(/pilot group of devices first/)).toBeInTheDocument();
    expect(screen.getByText(/Intune sees a Conflict and applies neither Rule mode/)).toBeInTheDocument();
  });

  it('warns before the download to check the per-rule exclusions after import, and where to add missing ones', () => {
    render(<SuggestedPolicyView assessments={assessments} saveFile={vi.fn()} copyText={vi.fn()} />);
    const alert = screen.getAllByRole('alert').find((a) => within(a).queryByText('Check the per-rule exclusions after import'));
    expect(alert).toHaveTextContent(/may arrive without its per-rule exclusions/);
    expect(alert).toHaveTextContent(/Do not assign the policy/);
    expect(alert).toHaveTextContent(/set the rule to Block in an endpoint security policy/);
    const download = screen.getByRole('button', { name: /Download Suggested policy/ });
    expect(alert?.compareDocumentPosition(download)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByText(/Check that every rule with Suggested exclusions has them as per-rule exclusions/)).toBeInTheDocument();
  });

  it('copies the Suggested exclusions of one rule, one per line, and says so', async () => {
    const copyText = vi.fn().mockResolvedValue(undefined);
    const twoPaths: RuleAssessment[] = [
      { kind: 'verdict', rule: lsass, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Program Files\\A\\a.exe', 'C:\\Program Files\\B\\b.exe'], coverage },
      { kind: 'verdict', rule: wmi, verdict: 'Ready to block', reason: 'r', paths: [], coverage },
    ];
    render(<SuggestedPolicyView assessments={twoPaths} saveFile={vi.fn()} copyText={copyText} />);
    expect(screen.queryByRole('button', { name: `Copy the Suggested exclusions for ${wmi.name}` })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Copy the Suggested exclusions for ${lsass.name}` }));
    expect(copyText).toHaveBeenCalledWith('C:\\Program Files\\A\\a.exe\nC:\\Program Files\\B\\b.exe');
    expect(await screen.findByText(`Copied the Suggested exclusions for ${lsass.name}.`)).toBeInTheDocument();
  });

  it('says when the Suggested exclusions could not be copied', async () => {
    const copyText = vi.fn().mockRejectedValue(new Error('Clipboard access was denied.'));
    render(<SuggestedPolicyView assessments={assessments} saveFile={vi.fn()} copyText={copyText} />);
    fireEvent.click(screen.getByRole('button', { name: `Copy the Suggested exclusions for ${lsass.name}` }));
    await waitFor(() =>
      expect(screen.getAllByRole('alert').find((a) => within(a).queryByText(/Could not copy/))).toHaveTextContent(
        `Could not copy the Suggested exclusions for ${lsass.name}. Clipboard access was denied. Select them in the list and copy them yourself.`,
      ),
    );
  });

  it('gives no exclusions warning or copy buttons when no rule has Suggested exclusions', () => {
    render(<SuggestedPolicyView assessments={[assessments[2] as RuleAssessment]} saveFile={vi.fn()} copyText={vi.fn()} />);
    expect(screen.queryByText('Check the per-rule exclusions after import')).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Download Suggested policy/ })).toBeInTheDocument();
  });

  it('says there is no Suggested policy yet when no rule is ready', () => {
    render(<SuggestedPolicyView assessments={[assessments[0] as RuleAssessment]} saveFile={vi.fn()} />);
    expect(screen.getByText('No Suggested policy yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('offers no download when a Suggested exclusion is one Intune does not take, and shows its path as text', () => {
    const invalid: RuleAssessment[] = [
      { kind: 'verdict', rule: lsass, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Program Files\\<b>Contoso</b>\\agent.exe'], coverage },
    ];
    const { container } = render(<SuggestedPolicyView assessments={invalid} saveFile={vi.fn()} copyText={vi.fn()} />);
    expect(screen.getByText(/could not be made.*Intune does not take.*<b>Contoso<\/b>/)).toBeInTheDocument();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });

  it('offers no download when a Suggested exclusion is in a User-writable location', () => {
    const unsafe: RuleAssessment[] = [
      { kind: 'verdict', rule: lsass, verdict: 'Ready with exclusions', reason: 'r', paths: ['C:\\Users\\alex\\AppData\\agent.exe'], coverage },
    ];
    render(<SuggestedPolicyView assessments={unsafe} saveFile={vi.fn()} />);
    expect(screen.getByText(/could not be made/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
  });
});
