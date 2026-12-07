# The User can adjust the Suggested policy

The Analysis decides the advice: the Verdicts and the Suggested policy follow the rules in `CONTEXT.md` and do not change because of anything the User does. The User knows things the Analysis cannot see, such as a rule they want in Block mode despite its Audit events, or an application they trust, so before downloading they may adjust the policy: leave a ready rule out, untick a Suggested exclusion, add a Not ready rule, and tick a path from a rule's Audit events as a Chosen exclusion. The result is the Adjusted policy.

The User deviates only within these limits:

- A Chosen exclusion is a path from the rule's own Audit events; a path cannot be typed.
- A path in a User-writable location, an empty path and a path Intune does not take as an exclusion can never be ticked. The policy builder refuses them too, not only the page.
- Only Ready to block, Ready with exclusions and Not ready rules can be in the policy, and only in Block mode. A No evidence rule cannot be added, and no rule can be set to Audit or Warn.
- The differences are visible: the page calls it the Adjusted policy, the User confirms that it differs from the Suggested policy before downloading, and the policy's name and description say it was adjusted and list every difference.

The choices live in the page's memory only. They are never stored, in the browser or anywhere else (ADR-0003), and are gone after a reload.

## Considered Options

- **No adjusting:** the User would edit the imported policy in Intune instead, where nothing stops an exclusion in a User-writable location and nothing records how it differs from the advice. Rejected.
- **Free-text exclusions:** a typed path has no Audit events behind it, so the page cannot say what excluding it changes, and a typo or a broad folder would weaken the rule unseen. Rejected.
- **Letting the User's choices change the Verdicts:** the Verdicts would then show the User's wishes instead of what the Audit events say. Rejected.

## Consequences

- ADR-0008 keeps holding for the unadjusted Suggested policy, which downloads exactly as before.
- The maximum number of Suggested exclusions per rule decides the Verdict, not what the User may choose; above it the page warns that many exclusions weaken the rule.
- For each rule the page shows how many Audit events, and from up to how many devices, blocking it will block, and warns when not every application and path was read.
- An Adjusted policy can block what the Analysis advised against. The page and the policy description make that visible; the decision is the User's.
