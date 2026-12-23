// Loaded into a real editor page by test/browser/proposal-review.ts: the review card and the proposal functions the
// chat dock will use, on window.review.
import { proposalCard } from '../../src/app/proposal-review.ts';
import { createProposal, parseProposalInput } from '../../src/app/proposals.ts';
import { revisionOf } from '../../src/app/proposal-review.ts';

(window as any).review = { proposalCard, createProposal, parseProposalInput, revisionOf };
