import { useId, useRef, useState, type RefObject } from 'react';
import { SecMinds } from '../design-system';
import {
  chosenExclusions,
  isSuggested,
  refusalFor,
  hasManyExclusions,
  impactOf,
  isExcluded,
  type AdjustableRule,
  type ExclusionRow,
  type RuleChoice,
} from '../analysis/policyAdjustment';
import { AUDIT_EVENT_GROUPS_PER_RULE } from '../analysis/queries';
import { MAX_SUGGESTED_EXCLUSIONS, OBSERVATION_WINDOW_DAYS } from '../analysis/thresholds';
import { count, plural } from './countText';
import { devicesText } from './devicesText';
import { VerdictBadge } from './Verdicts';

const { Accordion, Alert, Badge, Button, Checkbox, Pagination, Table } = SecMinds;

/** Rows of Audit events shown per page under a rule. */
export const ROWS_PER_PAGE = 25;

const orUnknown = (text: string) => text || 'Unknown';

/** What the User does with one rule. */
export interface RuleActions {
  onInPolicy: (inPolicy: boolean) => void;
  onExclusion: (path: string, ticked: boolean) => void;
}

/** How the rule stands in the policy, in words: never in color alone. */
function PolicyBadge({ rule, choice }: { rule: AdjustableRule; choice: RuleChoice }) {
  const suggested = isSuggested(rule);
  if (choice.inPolicy && !suggested) return <Badge tone="warning" icon>Added by you</Badge>;
  if (!choice.inPolicy && suggested) return <Badge tone="neutral" icon="x">Left out by you</Badge>;
  return null;
}

/** The paths that are, or were suggested to be, the rule's exclusions, each with a checkbox. */
function Exclusions({
  rule,
  choice,
  onExclusion,
  heading,
}: { rule: AdjustableRule; choice: RuleChoice; heading: RefObject<HTMLHeadingElement | null> } & Pick<RuleActions, 'onExclusion'>) {
  const paths = [
    ...rule.suggestedExclusions.map((path) => ({ path, kind: 'Suggested exclusion' })),
    ...chosenExclusions(rule, choice).map((path) => ({ path, kind: 'Chosen exclusion' })),
  ];
  if (paths.length === 0) return <p className="app-text">No exclusions.</p>;
  return (
    <fieldset className="app-fieldset">
      <legend className="app-text">Exclusions</legend>
      {paths.map(({ path, kind }) => {
        const ticked = isExcluded(choice, path);
        // A Suggested exclusion that can never be one again is not offered once unticked.
        const refused = ticked ? null : refusalFor(rule, path);
        return (
          <Checkbox
            key={`${kind}:${path}`}
            checked={ticked}
            disabled={refused !== null}
            onChange={(event) => {
              onExclusion(path, event.currentTarget.checked);
              // An unticked Chosen exclusion leaves this list, so focus goes to the rule rather than nowhere.
              if (kind === 'Chosen exclusion' && !event.currentTarget.checked) heading.current?.focus();
            }}
            label={
              <span className="app-break">
                {path} <span className="app-hint">({kind}{refused ? `; ${refused}` : ''})</span>
              </span>
            }
          />
        );
      })}
    </fieldset>
  );
}

/** One row's checkbox, or why it cannot be ticked. */
function RowChoice({ rule, row, ticked, onExclusion }: { rule: AdjustableRule; row: ExclusionRow; ticked: boolean } & Pick<RuleActions, 'onExclusion'>) {
  const noteId = useId();
  const label = <span className="app-visually-hidden">Exclude {orUnknown(row.path)} from {rule.rule.name}</span>;
  if (row.refused) {
    return (
      <>
        <Checkbox disabled checked={false} label={label} aria-describedby={noteId} />
        <span id={noteId} className="app-hint app-block app-break">
          {row.refused}
        </span>
      </>
    );
  }
  return (
    <>
      <Checkbox
        checked={ticked}
        onChange={(event) => onExclusion(row.path, event.currentTarget.checked)}
        label={label}
        aria-describedby={row.note ? noteId : undefined}
      />
      {row.note && (
        <span id={noteId} className="app-hint app-block app-break">
          Note: {row.note}
        </span>
      )}
    </>
  );
}

/** Every group of the rule's Audit events that was read, a page at a time, each with a checkbox. */
function AuditEventRows({ rule, choice, onExclusion }: { rule: AdjustableRule; choice: RuleChoice } & Pick<RuleActions, 'onExclusion'>) {
  const [chosenPage, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rule.rows.length / ROWS_PER_PAGE));
  // A new read of the Analysis can return fewer rows.
  const page = Math.min(chosenPage, pages);
  const shown = rule.rows.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  return (
    <>
      <div className="app-table-scroll">
        <Table
          caption={`Audit events of ${rule.rule.name} per application and path${pages > 1 ? `, page ${page} of ${pages}` : ''}`}
          columns={[
            {
              key: 'exclude',
              label: 'Exclude',
              render: (row: ExclusionRow) => (
                <RowChoice rule={rule} row={row} ticked={isExcluded(choice, row.path)} onExclusion={onExclusion} />
              ),
            },
            {
              key: 'application',
              label: 'Application',
              render: (row: ExclusionRow) => (
                <>
                  <span className="app-break">{orUnknown(row.group.application)}</span>
                  {row.group.applicationFolder && <span className="app-hint app-block app-break">{row.group.applicationFolder}</span>}
                </>
              ),
            },
            { key: 'path', label: 'Path', render: (row: ExclusionRow) => <span className="app-break">{orUnknown(row.group.path)}</span> },
            { key: 'events', label: 'Audit events', align: 'right', render: (row: ExclusionRow) => count(row.group.events) },
            { key: 'devices', label: 'Devices', align: 'right', render: (row: ExclusionRow) => count(row.group.devices) },
          ]}
          rows={shown}
        />
      </div>
      {pages > 1 && <Pagination page={page} pages={pages} onChange={setPage} />}
    </>
  );
}

/** What blocking the rule blocks, with the warnings that go with its exclusions. */
function Impact({ rule, choice, id }: { rule: AdjustableRule; choice: RuleChoice; id: string }) {
  const { events, devices } = impactOf(rule, choice.exclusions);
  const window = `the last ${OBSERVATION_WINDOW_DAYS} days`;
  const what =
    events === 0
      ? `No Audit events of ${window} will be blocked.`
      : devices === 0
        ? `${plural(events, 'Audit event', 'Audit events')} will be blocked, judged by ${window}.`
        : `${plural(events, 'Audit event', 'Audit events')} from ${devices > 1 ? 'up to ' : ''}${plural(devices, 'device', 'devices')} will be blocked, judged by ${window}.`;
  const unless = isSuggested(rule) ? 'If you put it back' : 'If you add it';
  return (
    <>
      <p id={id} className="app-text" aria-live="polite">
        <strong>{choice.inPolicy ? what : `${unless}: ${what}`}</strong>
      </p>
      {!rule.complete && (
        <Alert tone="warning" title="The Audit events are incomplete">
          {`Not every application and path was read: advanced hunting returns at most ${count(AUDIT_EVENT_GROUPS_PER_RULE)} per rule, or new Audit events arrived while they were counted. The list is incomplete, so blocking this rule can block more than shown.`}
        </Alert>
      )}
      {hasManyExclusions(choice.exclusions) && (
        <Alert tone="warning" title="Many exclusions weaken the rule">
          {`This rule has ${count(choice.exclusions.length)} exclusions. The Analysis suggests at most ${MAX_SUGGESTED_EXCLUSIONS}: every exclusion is a file the rule no longer protects against.`}
        </Alert>
      )}
    </>
  );
}

/** One rule of the policy: its Verdict, whether it is in the policy, its exclusions and its Audit events. */
export function PolicyRule({ rule, choice, onInPolicy, onExclusion }: { rule: AdjustableRule; choice: RuleChoice } & RuleActions) {
  const headingId = useId();
  const impactId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const suggested = isSuggested(rule);
  // Without Audit events there is nothing to block or exclude: one line says so, instead of the exclusions, impact and table.
  // Not when the Audit events were not all read: then the Impact and its warning show.
  const quiet = rule.complete && rule.rows.length === 0 && rule.suggestedExclusions.length === 0 && choice.exclusions.length === 0;
  return (
    <section className="app-policy-rule" aria-labelledby={headingId}>
      <div className="app-policy-rule-head">
        <div className="app-policy-rule-summary">
          <h5 id={headingId} ref={heading} tabIndex={-1} className="app-policy-rule-title">
            {rule.rule.name}
          </h5>
          <div className="app-row app-wrap">
            <VerdictBadge verdict={rule.verdict} />
            <PolicyBadge rule={rule} choice={choice} />
            <span className="app-policy-rule-meta">
              Coverage: {rule.coverage ? devicesText(rule.coverage.auditDevices, rule.coverage.devices) : 'Not available'}
            </span>
            {quiet && (
              <span id={impactId} className="app-policy-rule-meta">
                No Audit events in the last {OBSERVATION_WINDOW_DAYS} days: nothing to block or exclude.
              </span>
            )}
          </div>
        </div>
        <Button variant="secondary" size="sm" aria-describedby={impactId} onClick={() => onInPolicy(!choice.inPolicy)}>
          {suggested
            ? choice.inPolicy
              ? 'Leave out of the policy'
              : 'Put back in the policy'
            : choice.inPolicy
              ? 'Remove from the policy'
              : 'Add to policy'}
        </Button>
      </div>
      {!suggested && <p className="app-text app-hint">{rule.reason}</p>}
      {!quiet && (
        <>
          <Exclusions rule={rule} choice={choice} onExclusion={onExclusion} heading={heading} />
          <Impact rule={rule} choice={choice} id={impactId} />
          {rule.rows.length > 0 && (
            <Accordion
              items={[
                {
                  title: `Audit events: ${plural(rule.rows.length, 'application and path', 'applications and paths')}`,
                  content: <AuditEventRows rule={rule} choice={choice} onExclusion={onExclusion} />,
                },
              ]}
            />
          )}
        </>
      )}
    </section>
  );
}
