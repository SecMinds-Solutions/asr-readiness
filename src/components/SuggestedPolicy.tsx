import { useMemo, useState } from 'react';
import { SecMinds } from '../design-system';
import { suggestedPolicy, type SuggestedPolicy, type SuggestedRule } from '../analysis/suggestedPolicy';
import type { RuleAssessment } from '../analysis/verdicts';
import { errorMessage } from '../errorMessage';
import { devicesText } from './devicesText';
import { copyInBrowser, type CopyText } from './copyText';
import { saveInBrowser, type SaveFile } from './saveFile';
import { VerdictBadge } from './Verdicts';

const { Alert, Button, Card, EmptyState, Table } = SecMinds;

type Built = { status: 'built'; value: SuggestedPolicy } | { status: 'none' } | { status: 'failed'; message: string };

function build(assessments: RuleAssessment[]): Built {
  try {
    const value = suggestedPolicy(assessments, new Date());
    return value ? { status: 'built', value } : { status: 'none' };
  } catch (error) {
    return { status: 'failed', message: errorMessage(error) };
  }
}

function Exclusions({ rule }: { rule: SuggestedRule }) {
  if (rule.exclusions.length === 0) return <>None</>;
  return (
    <ul className="app-list app-break">
      {rule.exclusions.map((path) => (
        <li key={path}>{path}</li>
      ))}
    </ul>
  );
}

type Copied = { status: 'idle' } | { status: 'copied' } | { status: 'failed'; message: string };

/** One rule's Suggested exclusions with a button that copies them, one per line. */
function CopyExclusions({ rule, copyText }: { rule: SuggestedRule; copyText: CopyText }) {
  const [copied, setCopied] = useState<Copied>({ status: 'idle' });
  const name = rule.rule.name;
  const copy = () => {
    // Back to idle first, so a second copy is announced again.
    setCopied({ status: 'idle' });
    copyText(rule.exclusions.join('\n')).then(
      () => setCopied({ status: 'copied' }),
      (error: unknown) => setCopied({ status: 'failed', message: errorMessage(error) }),
    );
  };
  return (
    <li>
      <p className="app-text">
        <strong>{name}</strong>
      </p>
      <Exclusions rule={rule} />
      <div className="app-row">
        <Button variant="secondary" size="sm" icon="copy" onClick={copy} aria-label={`Copy the Suggested exclusions for ${name}`}>
          Copy
        </Button>
        <p className="body-sm app-copy-status" role="status">
          {copied.status === 'copied' && `Copied the Suggested exclusions for ${name}.`}
        </p>
      </div>
      {copied.status === 'failed' && (
        <Alert tone="danger">
          Could not copy the Suggested exclusions for {name}. {copied.message} Select them in the list and copy them yourself.
        </Alert>
      )}
    </li>
  );
}

/** The rules a Suggested policy sets to Block with their Suggested exclusions, the download, and how to deploy it. */
export function SuggestedPolicyView({
  assessments,
  saveFile = saveInBrowser,
  copyText = copyInBrowser,
}: {
  assessments: RuleAssessment[];
  saveFile?: SaveFile;
  copyText?: CopyText;
}) {
  const built = useMemo(() => build(assessments), [assessments]);

  if (built.status === 'failed') {
    return (
      <Alert tone="danger" title="No Suggested policy">
        <p className="app-text">The Suggested policy could not be made, so none is offered. {built.message}</p>
      </Alert>
    );
  }
  if (built.status === 'none') {
    return (
      <Card title="Rules the Suggested policy sets to Block mode">
        <EmptyState title="No Suggested policy yet">
          No ASR rule is Ready to block or Ready with exclusions, so there is nothing to set to Block.
        </EmptyState>
      </Card>
    );
  }

  const { rules, policy, fileName } = built.value;
  const withExclusions = rules.filter((rule) => rule.exclusions.length > 0);
  return (
    <Card title="Rules the Suggested policy sets to Block mode">
      <p className="app-text">
        The Suggested policy sets the ASR rules below to Block mode, with their Suggested exclusions. Rules that are not ready
        are not in it, so it leaves them as your own policies set them. Each Verdict speaks only for the devices in its
        Coverage, so check devices outside it in the pilot. ASR Compass never changes anything in your Tenant:
        you import, assign and deploy the policy yourself.
      </p>
      <Table
        caption="ASR rules the Suggested policy sets to Block mode, with their Coverage and Suggested exclusions"
        columns={[
          { key: 'name', label: 'ASR rule', render: (row: SuggestedRule) => row.rule.name },
          {
            key: 'verdict',
            label: 'Verdict',
            render: (row: SuggestedRule) => <VerdictBadge verdict={row.verdict} />,
          },
          {
            key: 'coverage',
            label: 'Coverage',
            align: 'right',
            render: (row: SuggestedRule) =>
              row.coverage ? devicesText(row.coverage.auditDevices, row.coverage.devices) : 'Not available',
          },
          { key: 'exclusions', label: 'Suggested exclusions', render: (row: SuggestedRule) => <Exclusions rule={row} /> },
        ]}
        rows={rules}
      />
      {withExclusions.length > 0 && (
        <Alert tone="warning" title="Check the per-rule exclusions after import">
          A rule in the imported policy may arrive without its per-rule exclusions: set to Block, with its ASR Only Per Rule
          Exclusions list empty. Do not assign the policy while a rule misses its Suggested exclusions, because the rule would then
          block the files they let through. Microsoft supports per-rule exclusions only in endpoint security policies. If you
          cannot add them to the imported policy, remove that rule from it and set the rule to Block in an endpoint security policy
          instead (Endpoint security, then Attack surface reduction, profile Attack Surface Reduction Rules), with its Suggested
          exclusions from the list below, each as its own entry.
        </Alert>
      )}
      <div className="app-row">
        <Button icon="download" onClick={() => saveFile(fileName, `${JSON.stringify(policy, null, 2)}\n`)}>
          Download Suggested policy
        </Button>
      </div>
      <h4 className="h4">How to deploy it</h4>
      <ol className="app-list">
        <li>
          In the Microsoft Intune admin center, go to Devices, then Configuration, and choose Create, then Import policy. Select
          the downloaded file and give the policy a name.
        </li>
        <li>
          Open the imported policy and check its rules before you assign it.
          {withExclusions.length > 0 &&
            ' Check that every rule with Suggested exclusions has them as per-rule exclusions. If one does not, follow the warning above before you assign the policy.'}
        </li>
        <li>
          Assign it to a pilot group of devices first. Watch what the rules block on those devices in Microsoft Defender for a
          while, then widen the assignment step by step.
        </li>
      </ol>
      {withExclusions.length > 0 && (
        <>
          <h4 className="h4">Suggested exclusions to copy</h4>
          <ul className="app-list app-copy-list">
            {withExclusions.map((rule) => (
              <CopyExclusions key={rule.rule.guid} rule={rule} copyText={copyText} />
            ))}
          </ul>
        </>
      )}
      <Alert tone="warning" title="Avoid a Conflict with your current policies">
        <p className="app-text">
          Your current Intune policies set these rules to Audit mode. On a device that gets both those policies and the Suggested
          policy, Intune sees a Conflict and applies neither Rule mode, so the rule stops auditing as well. Remove these rules
          from the policies that set them to Audit mode, or exclude the pilot group from those policies. Excluding the group also
          removes the other rules in those policies from the pilot devices.
        </p>
      </Alert>
    </Card>
  );
}
