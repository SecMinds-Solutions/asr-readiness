import { useMemo, useRef, useState } from 'react';
import { SecMinds } from '../design-system';
import type { AuditEvents } from '../analysis/auditEvents';
import {
  adjustableRules,
  adjustedPolicy,
  choiceOf,
  differenceLines,
  differences,
  isAdjusted,
  isSuggested,
  suggestedChoices,
  withExclusion,
  withRuleInPolicy,
  type AdjustableRule,
  type Choices,
} from '../analysis/policyAdjustment';
import { suggestedPolicy, type BlockedRule, type SuggestedPolicy } from '../analysis/suggestedPolicy';
import type { RuleAssessment } from '../analysis/verdicts';
import { errorMessage } from '../errorMessage';
import { copyInBrowser, type CopyText } from './copyText';
import { PolicyRule } from './PolicyRule';
import { saveInBrowser, type SaveFile } from './saveFile';

const { Alert, Button, Card, Checkbox, EmptyState } = SecMinds;

type Built = { status: 'built'; value: SuggestedPolicy | null } | { status: 'failed'; message: string };

function build(assessments: RuleAssessment[]): Built {
  try {
    return { status: 'built', value: suggestedPolicy(assessments, new Date()) };
  } catch (error) {
    return { status: 'failed', message: errorMessage(error) };
  }
}

type Copied = { status: 'idle' } | { status: 'copied' } | { status: 'failed'; message: string };

/** One rule's exclusions with a button that copies them, one per line. `what` names them: Suggested exclusions or exclusions. */
function CopyExclusions({ rule, what, copyText }: { rule: BlockedRule; what: string; copyText: CopyText }) {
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
      <ul className="app-list app-break">
        {rule.exclusions.map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
      <div className="app-row">
        <Button variant="secondary" size="sm" icon="copy" onClick={copy} aria-label={`Copy the ${what} for ${name}`}>
          Copy
        </Button>
        <p className="body-sm app-copy-status" role="status">
          {copied.status === 'copied' && `Copied the ${what} for ${name}.`}
        </p>
      </div>
      {copied.status === 'failed' && (
        <Alert tone="danger">
          Could not copy the {what} for {name}. {copied.message} Select them in the list and copy them yourself.
        </Alert>
      )}
    </li>
  );
}

/** The file to download: the Suggested policy as it is when nothing was adjusted, the Adjusted policy otherwise. */
function fileToSave(rules: AdjustableRule[], choices: Choices, adjusted: boolean, suggested: SuggestedPolicy | null) {
  if (!adjusted) return suggested;
  return adjustedPolicy(rules, choices, new Date());
}

/**
 * The rules the Suggested policy sets to Block, which the User can adjust before downloading it:
 * leave a rule out, untick a Suggested exclusion, add a Not ready rule and choose exclusions from its
 * Audit events (ADR-0011). The choices live in this component's state only: never in browser
 * storage, and gone after a reload.
 */
export function SuggestedPolicyView({
  assessments,
  auditEvents,
  saveFile = saveInBrowser,
  copyText = copyInBrowser,
}: {
  assessments: RuleAssessment[];
  auditEvents: AuditEvents;
  saveFile?: SaveFile;
  copyText?: CopyText;
}) {
  const built = useMemo(() => build(assessments), [assessments]);
  const rules = useMemo(() => adjustableRules(assessments, auditEvents), [assessments, auditEvents]);
  // The choices belong to the rules they were made for: reading the Analysis again starts from the Suggested policy.
  const [made, setMade] = useState(() => ({ rules, choices: suggestedChoices(rules), confirmed: false, failed: null as string | null }));
  const current = made.rules === rules ? made : { rules, choices: suggestedChoices(rules), confirmed: false, failed: null };
  const { choices, confirmed, failed } = current;
  const firstHeading = useRef<HTMLHeadingElement>(null);

  if (built.status === 'failed') {
    return (
      <Alert tone="danger" title="No Suggested policy">
        {`The Suggested policy could not be made, so none is offered. ${built.message}`}
      </Alert>
    );
  }
  if (rules.length === 0) {
    return (
      <Card title="Rules the Suggested policy sets to Block mode">
        <EmptyState title="No Suggested policy yet">
          No ASR rule is Ready to block or Ready with exclusions, so there is nothing to set to Block.
        </EmptyState>
      </Card>
    );
  }

  const found = differences(rules, choices);
  const adjusted = isAdjusted(found);
  const name = adjusted ? 'Adjusted policy' : 'Suggested policy';
  const inPolicy = rules.filter((rule) => choiceOf(choices, rule).inPolicy);
  const what = adjusted ? 'exclusions' : 'Suggested exclusions';
  const withExclusions = inPolicy.flatMap((rule): BlockedRule[] => {
    const { exclusions } = choiceOf(choices, rule);
    return exclusions.length > 0 ? [{ rule: rule.rule, exclusions }] : [];
  });
  const ready = rules.filter(isSuggested);
  const notReady = rules.filter((rule) => !isSuggested(rule));

  const change = (next: Choices) => setMade({ rules, choices: next, confirmed: false, failed: null });
  const setConfirmed = (value: boolean) => setMade({ ...current, confirmed: value });
  const setFailed = (message: string) => setMade({ ...current, failed: message });
  const reset = () => {
    change(suggestedChoices(rules));
    firstHeading.current?.focus();
  };
  const save = () => {
    try {
      const file = fileToSave(rules, choices, adjusted, built.value);
      if (file) saveFile(file.fileName, `${JSON.stringify(file.policy, null, 2)}\n`);
    } catch (error) {
      setFailed(errorMessage(error));
    }
  };

  const ruleList = (list: AdjustableRule[]) =>
    list.map((rule) => (
      <PolicyRule
        key={rule.rule.guid}
        rule={rule}
        choice={choiceOf(choices, rule)}
        onInPolicy={(value) => change(withRuleInPolicy(choices, rule, value))}
        onExclusion={(path, ticked) => change(withExclusion(choices, rule, path, ticked))}
      />
    ));

  return (
    <Card title={`Rules the ${name} sets to Block mode`}>
      <p className="app-text">
        The Suggested policy sets the ASR rules that are ready to Block mode, with their Suggested exclusions. Rules that are not ready
        are not in it, so it leaves them as your own policies set them. Each Verdict speaks only for the devices in its Coverage, so
        check devices outside it in the pilot. ASR Compass never changes anything in your Tenant: you import, assign and deploy the
        policy yourself.
      </p>
      <p className="app-text">
        You can adjust the policy before you download it: leave a rule out, untick a Suggested exclusion, add a Not ready rule, or
        tick a path from a rule&apos;s Audit events as a Chosen exclusion. Paths in a User-writable location, and paths Intune refuses,
        cannot be ticked. The Verdicts do not change. Your choices stay in this browser tab and are gone when you reload it.
      </p>
      {adjusted && (
        <Alert tone="info" title="This is an Adjusted policy">
          It differs from the Suggested policy. Reset to suggested puts every rule and exclusion back as the Analysis suggested.
        </Alert>
      )}
      {adjusted && (
        <div className="app-row">
          <Button variant="secondary" size="sm" icon="refresh-cw" onClick={reset}>
            Reset to suggested
          </Button>
        </div>
      )}

      <h4 className="h4" ref={firstHeading} tabIndex={-1}>
        In the Suggested policy
      </h4>
      {ready.length === 0 ? (
        <p className="app-text">No ASR rule is Ready to block or Ready with exclusions, so the Suggested policy sets no rule to Block.</p>
      ) : (
        ruleList(ready)
      )}
      {notReady.length > 0 && (
        <>
          <h4 className="h4">Not in the Suggested policy</h4>
          <p className="app-text">
            These rules are Not ready: blocking them blocks what their Audit events show. You can add one to the policy anyway, with
            or without exclusions; its Verdict stays Not ready.
          </p>
          {ruleList(notReady)}
        </>
      )}

      <h4 className="h4">Download</h4>
      {adjusted && (
        <>
          <p className="app-text">The Adjusted policy differs from the Suggested policy:</p>
          <ul className="app-list app-break">
            {differenceLines(found).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <Checkbox
            checked={confirmed}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
            label="I understand this policy differs from the Suggested policy"
          />
        </>
      )}
      {inPolicy.length === 0 && <p className="app-text">No rule is in the policy, so there is nothing to download.</p>}
      {failed && (
        <Alert tone="danger" title={`The ${name} could not be made`}>
          {failed}
        </Alert>
      )}
      {withExclusions.length > 0 && (
        <Alert tone="warning" title="Check the per-rule exclusions after import">
          {`A rule in the imported policy may arrive without its per-rule exclusions: set to Block, with its ASR Only Per Rule Exclusions list empty. Do not assign the policy while a rule misses its ${what}, because the rule would then block the files they let through. Microsoft supports per-rule exclusions only in endpoint security policies. If you cannot add them to the imported policy, remove that rule from it and set the rule to Block in an endpoint security policy instead (Endpoint security, then Attack surface reduction, profile Attack Surface Reduction Rules), with its ${what} from the list below, each as its own entry.`}
        </Alert>
      )}
      <div className="app-row">
        <Button icon="download" disabled={inPolicy.length === 0 || (adjusted && !confirmed)} onClick={save}>
          {`Download ${name}`}
        </Button>
      </div>

      <h4 className="h4">How to deploy it</h4>
      <ol className="app-list">
        <li>
          In the Microsoft Intune admin center, go to Devices, then Configuration, and choose Create, then Import policy. Select the
          downloaded file and give the policy a name.
        </li>
        <li>
          Open the imported policy and check its rules before you assign it.
          {withExclusions.length > 0 &&
            ` Check that every rule with ${what} has them as per-rule exclusions. If one does not, follow the warning above before you assign the policy.`}
        </li>
        <li>
          Assign it to a pilot group of devices first. Watch what the rules block on those devices in Microsoft Defender for a while,
          then widen the assignment step by step.
        </li>
      </ol>
      {withExclusions.length > 0 && (
        <>
          <h4 className="h4">{adjusted ? 'Exclusions to copy' : 'Suggested exclusions to copy'}</h4>
          <ul className="app-list app-copy-list">
            {withExclusions.map((rule) => (
              <CopyExclusions key={rule.rule.guid} rule={rule} what={what} copyText={copyText} />
            ))}
          </ul>
        </>
      )}
      <Alert tone="warning" title="Avoid a Conflict with your current policies">
        Your current Intune policies set these rules to Audit mode. On a device that gets both those policies and the {name}, Intune
        sees a Conflict and applies neither Rule mode, so the rule stops auditing as well. Remove these rules from the policies that
        set them to Audit mode, or exclude the pilot group from those policies. Excluding the group also removes the other rules in
        those policies from the pilot devices.
      </Alert>
    </Card>
  );
}
